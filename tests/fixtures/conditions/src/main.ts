import { runtimeLabel } from "#runtime";

export const greeting = `running on ${runtimeLabel()}`;

export function announce(): string {
  return runtimeLabel();
}
