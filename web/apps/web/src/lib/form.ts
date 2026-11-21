/** FormData entries can be files; every field these forms read is text. */
export function formText(form: FormData, name: string): string {
  const value = form.get(name);

  return value === null || value instanceof File ? "" : value;
}
