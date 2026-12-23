/** Increment a trailing number without losing padding, or treat an unnumbered label as number 1. */
export function nextDuplicateName(name: string, usedNames: ReadonlySet<string>): string {
  const digits = name.match(/\d+$/)?.[0];
  const prefix = digits ? name.slice(0, -digits.length) : `${name} `;
  let number = BigInt(digits ?? '1');
  let candidate: string;
  do {
    number += 1n;
    candidate = `${prefix}${number.toString().padStart(digits?.length ?? 0, '0')}`;
  } while (usedNames.has(candidate));
  return candidate;
}
