import { getDbType } from "./adapter";

/** "(?, ?, ?)" for an IN clause. Pass a non-empty list and spread it into the parameters. */
export const inList = (values: readonly unknown[]) => `(${values.map(() => "?").join(", ")})`;

export const foldText = (s: unknown) => (typeof s === "string" ? s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase() : null);

/** Matches a column against likeTerm(), ignoring case and accents: "brasov" finds "Brașov" */
export const likeFold = (column: string) =>
  getDbType() === "mysql" ? `${column} COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!'` : `fold(${column}) LIKE ? ESCAPE '!'`;

/** "contains this text", with the user's own % and _ taken literally */
export const likeTerm = (text: string) => `%${foldText(text)!.replace(/[!%_]/g, (c) => `!${c}`)}%`;
