// A file-name-safe slug: lowercase a-z0-9 runs joined by single dashes, at most 60 characters, 'x' if empty.
export function slugify(text) {
  const slug = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'x';
}
