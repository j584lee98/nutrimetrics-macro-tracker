export const LIBRARY_PAGE_SIZE = 20;

export type LibraryParams = { q?: string | string[]; page?: string | string[] };

export function parseLibraryParams(params: LibraryParams) {
  const query = typeof params.q === "string" ? params.q.trim() : "";
  if (Array.isArray(params.q) || query.length > 100) {
    return { query, page: 1, error: "Enter a search term of up to 100 characters." };
  }
  const pageText = params.page ?? "1";
  if (typeof pageText !== "string" || !/^[1-9]\d*$/.test(pageText) ||
      !Number.isSafeInteger((Number(pageText) - 1) * LIBRARY_PAGE_SIZE)) {
    return { query, page: 1, error: "Enter a valid page number." };
  }
  return { query, page: Number(pageText), error: "" };
}

export function libraryUrl(path: string, query: string, page: number) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

export function libraryNameFilter(query: string) {
  return query ? query.split(/\s+/).map((word) => ({ name: { contains: word } })) : [];
}
