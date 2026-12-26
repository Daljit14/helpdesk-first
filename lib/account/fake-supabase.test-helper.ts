type Row = Record<string, unknown>;

/** In-memory stand-in for the few Supabase calls the account code makes. */
export function createFakeSupabase(tables: Record<string, Row[]>) {
  const state = {
    tables,
    calls: [] as string[],
    failOn: null as string | null,
    client: null as unknown as ReturnType<typeof makeClient>,
  };
  const failure = (name: string) =>
    state.failOn === name ? { message: "failed" } : null;

  function query(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let range: [number, number] = [0, Infinity];
    let action: "select" | "delete" | Row = "select";
    let single = false;
    const run = () => {
      const error = failure(table);
      if (error) return { data: null, error };
      const all = (state.tables[table] ??= []);
      const matches = all.filter((row) => filters.every((f) => f(row)));
      if (action === "delete")
        state.tables[table] = all.filter((row) => !matches.includes(row));
      else if (action !== "select")
        matches.forEach((row) => Object.assign(row, action));
      const data = matches.slice(range[0], range[1] + 1);
      return { data: single ? (data[0] ?? null) : data, error: null };
    };
    const where = (filter: (row: Row) => boolean) => {
      filters.push(filter);
      return chain;
    };
    const chain = {
      select: () => chain,
      order: () => chain,
      eq: (key: string, value: unknown) => where((row) => row[key] === value),
      neq: (key: string, value: unknown) => where((row) => row[key] !== value),
      is: (key: string, value: null) =>
        where((row) => (row[key] ?? null) === value),
      not: (key: string) => where((row) => (row[key] ?? null) !== null),
      in: (key: string, values: unknown[]) =>
        where((row) => values.includes(row[key])),
      lte: (key: string, value: string) =>
        where((row) => String(row[key]) <= value),
      limit: (count: number) => {
        range = [0, count - 1];
        return chain;
      },
      range: (from: number, to: number) => {
        range = [from, to];
        return chain;
      },
      delete: () => {
        action = "delete";
        return chain;
      },
      update: (values: Row) => {
        action = values;
        return chain;
      },
      upsert: async (row: Row, options: { ignoreDuplicates: boolean }) => {
        const rows = (state.tables[table] ??= []);
        const existing = rows.find((r) => r.user_id === row.user_id);
        if (!existing) rows.push({ ...row });
        else if (!options.ignoreDuplicates) Object.assign(existing, row);
        return { error: failure(table) };
      },
      maybeSingle: () => {
        single = true;
        return chain;
      },
      then: <T>(resolve: (value: ReturnType<typeof run>) => T) =>
        Promise.resolve(run()).then(resolve),
    };
    return chain;
  }

  function makeClient() {
    return {
      from: query,
      rpc: async (name: string, args: { target: string }) => {
        const error = failure(name);
        if (!error) state.calls.push(`rpc ${name} ${args.target}`);
        return { error };
      },
      storage: {
        from: (bucket: string) => ({
          remove: async (paths: string[]) => {
            state.calls.push(`remove ${bucket} ${paths.join(",")}`);
            return { error: failure(bucket) };
          },
        }),
      },
      auth: {
        admin: {
          deleteUser: async (id: string, soft: boolean) => {
            state.calls.push(`deleteUser ${id} ${soft ? "soft" : "HARD"}`);
            return { error: null };
          },
        },
      },
    };
  }
  state.client = makeClient();
  return state;
}
