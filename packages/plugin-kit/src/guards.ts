/**
 * Reading a value out of plugin config without trusting the file.
 *
 * The config document is JSON the user may edit, so a "list of strings" read has
 * to prove the shape instead of casting it. Two plugins kept their own copy of
 * this guard; a fix to one would have left the other accepting garbage.
 */

/** Whether `value` is an array holding nothing but strings. */
export const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");
