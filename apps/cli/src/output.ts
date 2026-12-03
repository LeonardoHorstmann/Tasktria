// SPDX-License-Identifier: GPL-3.0-only
export function terminalText(value: string) {
  return value.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu, ' ');
}
