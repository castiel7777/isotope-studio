export function normalizeAnswer(value) {
  return value
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[.,!?;:()"']/g, "")
    .replace(/\s+/g, " ");
}