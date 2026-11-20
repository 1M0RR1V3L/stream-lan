#include "platform/linux/portal.hpp"

#include <fcntl.h>
#include <systemd/sd-bus.h>
#include <unistd.h>

#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace stream_lan::platform::portal {

namespace {

constexpr const char* kDestination = "org.freedesktop.portal.Desktop";
constexpr const char* kDesktop = "/org/freedesktop/portal/desktop";
constexpr const char* kScreenCast = "org.freedesktop.portal.ScreenCast";

// ScreenCast `types` and `cursor_mode` bit values from the portal specification.
constexpr std::uint32_t kMonitorOrWindow = 1U | 2U;
constexpr std::uint32_t kCursorHidden = 1U;
constexpr std::uint32_t kCursorEmbedded = 2U;
constexpr std::uint32_t kPersistUntilRevoked = 2U;
constexpr std::uint32_t kResponseCanceled = 1U;

using Value = std::variant<std::string, std::uint32_t, bool>;
using Options = std::vector<std::pair<std::string, Value>>;

void check(int result, const char* what) {
  if (result < 0) {
    throw std::runtime_error(std::string(what) + ": " + std::strerror(-result));
  }
}

void append_value(sd_bus_message* message, const Value& value) {
  if (const auto* text = std::get_if<std::string>(&value)) {
    check(sd_bus_message_append(message, "v", "s", text->c_str()), "portal option");
  } else if (const auto* number = std::get_if<std::uint32_t>(&value)) {
    check(sd_bus_message_append(message, "v", "u", *number), "portal option");
  } else {
    check(sd_bus_message_append(message, "v", "b", std::get<bool>(value) ? 1 : 0),
          "portal option");
  }
}

void append_options(sd_bus_message* message, const Options& options) {
  check(sd_bus_message_open_container(message, 'a', "{sv}"), "portal options");

  for (const auto& [key, value] : options) {
    check(sd_bus_message_open_container(message, 'e', "sv"), "portal options");
    check(sd_bus_message_append(message, "s", key.c_str()), "portal options");
    append_value(message, value);
    check(sd_bus_message_close_container(message), "portal options");
  }

  check(sd_bus_message_close_container(message), "portal options");
}

// Walks the a{sv} results of a Response; `on_entry` returns true when it read the variant.
void for_each_result(sd_bus_message* message,
                     const std::function<bool(std::string_view, sd_bus_message*)>& on_entry) {
  check(sd_bus_message_enter_container(message, 'a', "{sv}"), "portal results");

  while (sd_bus_message_enter_container(message, 'e', "sv") > 0) {
    const char* key = nullptr;
    check(sd_bus_message_read(message, "s", &key), "portal results");

    if (!on_entry(key, message)) {
      check(sd_bus_message_skip(message, "v"), "portal results");
    }

    check(sd_bus_message_exit_container(message), "portal results");
  }

  check(sd_bus_message_exit_container(message), "portal results");
}

std::string read_text(sd_bus_message* message) {
  char type = 0;
  const char* contents = nullptr;
  check(sd_bus_message_peek_type(message, &type, &contents), "portal results");
  // `session_handle` is a string in the spec, but some portals send an object path.
  const char* signature = contents != nullptr && contents[0] == 'o' ? "o" : "s";
  const char* text = nullptr;
  check(sd_bus_message_read(message, "v", signature, &text), "portal results");

  return text;
}

std::uint32_t read_first_node(sd_bus_message* message) {
  std::uint32_t first = 0;
  bool found = false;
  check(sd_bus_message_enter_container(message, 'v', "a(ua{sv})"), "portal streams");
  check(sd_bus_message_enter_container(message, 'a', "(ua{sv})"), "portal streams");

  while (sd_bus_message_enter_container(message, 'r', "ua{sv}") > 0) {
    std::uint32_t node = 0;
    check(sd_bus_message_read(message, "u", &node), "portal streams");
    check(sd_bus_message_skip(message, "a{sv}"), "portal streams");
    check(sd_bus_message_exit_container(message), "portal streams");

    if (!found) {
      first = node;
      found = true;
    }
  }

  check(sd_bus_message_exit_container(message), "portal streams");
  check(sd_bus_message_exit_container(message), "portal streams");

  if (!found) {
    throw std::runtime_error("the portal returned no stream");
  }

  return first;
}

std::filesystem::path token_file() {
  const char* state = std::getenv("XDG_STATE_HOME");
  const char* home = std::getenv("HOME");
  const std::filesystem::path base = state != nullptr && state[0] != '\0'
                                         ? std::filesystem::path(state)
                                         : std::filesystem::path(home != nullptr ? home : ".") /
                                               ".local" / "state";

  return base / "stream-lan" / "screencast-restore-token";
}

std::string load_token() {
  std::ifstream file(token_file());
  std::string token;
  std::getline(file, token);

  return token;
}

void save_token(const std::string& token) {
  const auto path = token_file();
  std::error_code ignored;
  std::filesystem::create_directories(path.parent_path(), ignored);
  std::ofstream(path, std::ios::trunc) << token << '\n';
  // The token lets this user's host skip the picker, so nobody else should read it.
  std::filesystem::permissions(path, std::filesystem::perms::owner_read |
                                         std::filesystem::perms::owner_write,
                               ignored);
}

struct Pending {
  bool done = false;
  std::uint32_t code = kResponseCanceled;
  std::function<void(sd_bus_message*)> parse;
  std::string error;
};

int on_response(sd_bus_message* message, void* data, sd_bus_error* /*error*/) {
  auto* pending = static_cast<Pending*>(data);
  pending->done = true;

  if (sd_bus_message_read(message, "u", &pending->code) < 0) {
    pending->code = kResponseCanceled;
    return 0;
  }

  try {
    if (pending->code == 0 && pending->parse) {
      pending->parse(message);
    }
  } catch (const std::exception& error) {
    pending->error = error.what();
  }

  return 0;
}

class Bus {
 public:
  explicit Bus(sd_bus* bus) : bus_(bus) {
    const char* unique = nullptr;
    check(sd_bus_get_unique_name(bus_, &unique), "D-Bus name");
    // ":1.42" becomes "1_42", the sender part of every Request object path.
    for (const char* c = unique + 1; *c != '\0'; ++c) {
      sender_ += *c == '.' ? '_' : *c;
    }
  }

  std::uint32_t property(const char* name) {
    std::uint32_t value = 0;
    sd_bus_error error = SD_BUS_ERROR_NULL;
    const int result =
        sd_bus_get_property_trivial(bus_, kDestination, kDesktop, kScreenCast, name, &error, 'u',
                                    &value);
    sd_bus_error_free(&error);

    return result < 0 ? 0 : value;
  }

  std::string token() { return "stream_lan_" + std::to_string(getpid()) + "_" + std::to_string(++count_); }

  // Calls a ScreenCast method that answers through a Request object, and waits for it.
  void request(const char* method, const std::string& token,
               const std::function<void(sd_bus_message*)>& append_arguments,
               std::function<void(sd_bus_message*)> parse) {
    const std::string path = std::string(kDesktop) + "/request/" + sender_ + "/" + token;
    Pending pending;
    pending.parse = std::move(parse);

    // Subscribed before the call, so a fast Response cannot slip past.
    sd_bus_slot* slot = nullptr;
    check(sd_bus_match_signal(bus_, &slot, nullptr, path.c_str(), "org.freedesktop.portal.Request",
                              "Response", on_response, &pending),
          "portal response");
    const std::unique_ptr<sd_bus_slot, decltype(&sd_bus_slot_unref)> owned(slot, sd_bus_slot_unref);

    // The reply only carries the Request path, which `path` already predicted.
    sd_bus_message_unref(call(method, append_arguments));

    while (!pending.done) {
      const int processed = sd_bus_process(bus_, nullptr);
      check(processed, "D-Bus");

      if (processed == 0) {
        check(sd_bus_wait(bus_, UINT64_MAX), "D-Bus");
      }
    }

    if (pending.code == kResponseCanceled) {
      throw std::runtime_error("the screen share was canceled in the picker");
    }

    if (pending.code != 0 || !pending.error.empty()) {
      throw std::runtime_error("the desktop portal refused the screen share " + pending.error);
    }
  }

  sd_bus_message* call(const char* method,
                       const std::function<void(sd_bus_message*)>& append_arguments) {
    sd_bus_message* message = nullptr;
    check(sd_bus_message_new_method_call(bus_, &message, kDestination, kDesktop, kScreenCast,
                                         method),
          method);
    const std::unique_ptr<sd_bus_message, decltype(&sd_bus_message_unref)> owned(
        message, sd_bus_message_unref);
    append_arguments(message);

    sd_bus_error error = SD_BUS_ERROR_NULL;
    sd_bus_message* reply = nullptr;
    const int result = sd_bus_call(bus_, message, 0, &error, &reply);
    const std::string reason = error.message != nullptr ? error.message : "";
    sd_bus_error_free(&error);

    if (result < 0) {
      throw std::runtime_error(std::string(method) + " failed: " +
                               (reason.empty() ? std::strerror(-result) : reason));
    }

    return reply;
  }

 private:
  sd_bus* bus_;
  std::string sender_;
  unsigned count_ = 0;
};

}  // namespace

std::unique_ptr<Session> Session::open() {
  std::unique_ptr<Session> session(new Session());
  check(sd_bus_open_user(&session->bus_), "D-Bus session bus");
  Bus bus(session->bus_);

  const auto version = bus.property("version");
  const auto cursors = bus.property("AvailableCursorModes");

  if (version == 0) {
    throw std::runtime_error("no ScreenCast portal on this desktop (install xdg-desktop-portal)");
  }

  auto token = bus.token();
  bus.request("CreateSession", token,
              [&](sd_bus_message* m) {
                append_options(m, {{"handle_token", token}, {"session_handle_token", bus.token()}});
              },
              [&](sd_bus_message* m) {
                for_each_result(m, [&](std::string_view key, sd_bus_message* value) {
                  if (key != "session_handle") {
                    return false;
                  }
                  session->handle_ = read_text(value);
                  return true;
                });
              });

  if (session->handle_.empty()) {
    throw std::runtime_error("the portal returned no session");
  }

  token = bus.token();
  Options select = {{"handle_token", token},
                    {"types", kMonitorOrWindow},
                    {"multiple", false},
                    {"cursor_mode", (cursors & kCursorEmbedded) != 0 ? kCursorEmbedded : kCursorHidden}};

  // Restoring a picked source arrived in version 4 of the interface.
  if (version >= 4) {
    select.emplace_back("persist_mode", kPersistUntilRevoked);
    if (auto saved = load_token(); !saved.empty()) {
      select.emplace_back("restore_token", saved);
    }
  }

  bus.request("SelectSources", token,
              [&](sd_bus_message* m) {
                check(sd_bus_message_append(m, "o", session->handle_.c_str()), "SelectSources");
                append_options(m, select);
              },
              nullptr);

  token = bus.token();
  std::string restore;
  bus.request("Start", token,
              [&](sd_bus_message* m) {
                check(sd_bus_message_append(m, "os", session->handle_.c_str(), ""), "Start");
                append_options(m, {{"handle_token", token}});
              },
              [&](sd_bus_message* m) {
                for_each_result(m, [&](std::string_view key, sd_bus_message* value) {
                  if (key == "streams") {
                    session->node_id_ = read_first_node(value);
                    return true;
                  }
                  if (key == "restore_token") {
                    restore = read_text(value);
                    return true;
                  }
                  return false;
                });
              });

  if (!restore.empty()) {
    save_token(restore);
  }

  sd_bus_message* reply = bus.call("OpenPipeWireRemote", [&](sd_bus_message* m) {
    check(sd_bus_message_append(m, "o", session->handle_.c_str()), "OpenPipeWireRemote");
    append_options(m, {});
  });
  const std::unique_ptr<sd_bus_message, decltype(&sd_bus_message_unref)> owned(
      reply, sd_bus_message_unref);
  int fd = -1;
  check(sd_bus_message_read(reply, "h", &fd), "OpenPipeWireRemote");
  // The message owns the fd it carries, so keep a copy that outlives it.
  session->pipewire_fd_ = fcntl(fd, F_DUPFD_CLOEXEC, 3);
  check(session->pipewire_fd_ < 0 ? -errno : 0, "PipeWire fd");

  return session;
}

Session::~Session() {
  if (pipewire_fd_ >= 0) {
    close(pipewire_fd_);
  }

  if (bus_ != nullptr && !handle_.empty()) {
    sd_bus_call_method(bus_, kDestination, handle_.c_str(), "org.freedesktop.portal.Session",
                       "Close", nullptr, nullptr, "");
  }

  sd_bus_flush_close_unref(bus_);
}

int Session::take_pipewire_fd() { return std::exchange(pipewire_fd_, -1); }

}  // namespace stream_lan::platform::portal
