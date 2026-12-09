const PAGE = 1000;

// Callers must order by a unique key (or append one) before applying the range.
// Fetch payments as their own collection: embedded relations can have row caps too.
export async function loadPages<T>(
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message), error);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}
