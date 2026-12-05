/** Portal actions refuse to run while a director is previewing the portal as a customer. */
export function assertNotPreview(c: { preview: boolean }) {
  if (c.preview) throw new Error("This is a preview, so nothing can be changed.");
}
