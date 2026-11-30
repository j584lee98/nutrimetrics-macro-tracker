import Link from "next/link";
import { LIBRARY_PAGE_SIZE, libraryUrl } from "@/lib/library-navigation";

export function LibrarySearch({ path, label, query, error }: {
  path: string; label: string; query: string; error: string;
}) {
  return <>
    <form className="search-form library-search" action={path}>
      <label className="visually-hidden" htmlFor="library-query">Search {label}</label>
      <input key={query} id="library-query" type="search" name="q" defaultValue={query} maxLength={100} placeholder={`Search ${label}`} />
      <button className="button button-small" type="submit">Search</button>
      {query && <Link className="button button-secondary button-small" href={path}>Clear</Link>}
    </form>
    {error && <p className="form-error" role="alert">{error} <Link href={path}>Reset search</Link></p>}
  </>;
}

export function LibraryPagination({ path, label, query, page, total }: {
  path: string; label: string; query: string; page: number; total: number;
}) {
  const pages = Math.ceil(total / LIBRARY_PAGE_SIZE);
  if (!total) return null;
  const start = (page - 1) * LIBRARY_PAGE_SIZE + 1;
  const end = Math.min(page * LIBRARY_PAGE_SIZE, total);
  return <>
    <p className="search-summary">Showing {start.toLocaleString()}–{end.toLocaleString()} of {total.toLocaleString()} {label}.</p>
    {pages > 1 && <nav className="pagination" aria-label={`${label} pages`}>
      {page > 1 ? <Link className="button button-secondary button-small" href={libraryUrl(path, query, page - 1)}>Previous</Link> : <span>Previous</span>}
      <span>Page {page.toLocaleString()} of {pages.toLocaleString()}</span>
      {page < pages ? <Link className="button button-secondary button-small" href={libraryUrl(path, query, page + 1)}>Next</Link> : <span>Next</span>}
    </nav>}
  </>;
}
