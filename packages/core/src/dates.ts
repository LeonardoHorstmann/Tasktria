// SPDX-License-Identifier: GPL-3.0-only
const dayMs = 86_400_000;

export const dayNumber = (date: string) => Date.parse(date + 'T00:00:00Z') / dayMs;
export const dateLabel = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
