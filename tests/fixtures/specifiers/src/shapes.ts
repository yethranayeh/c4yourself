class Box {
  open(): number {
    return 1;
  }
}

class Thing {
  constructor() {}
}

function make(): Box {
  return new Box();
}

function holder(): { Thing: typeof Thing } {
  return { Thing };
}

function makeCallback(): () => void {
  return () => {};
}

async function load(): Promise<Array<string>> {
  return [];
}

export function keepsNullish(aliases: Array<string> | undefined): void {
  (aliases ?? []).some(String);
}

export function keepsLogical(items: Array<string>): void {
  (items || []).some(String);
  (items && []).some(String);
}

export function keepsConditional(flag: boolean, items: Array<string>): void {
  (flag ? items : []).some(String);
}

export function keepsAssignment(items: Array<string>): Array<string> {
  (items = []).some(String);
  return items;
}

export function keepsComma(items: Array<string>): void {
  (void 0, items).some(String);
}

export function keepsArithmetic(left: number, right: number): string {
  return (left + right).toFixed(2);
}

export async function keepsAwait(): Promise<void> {
  (await load()).some(String);
}

export function keepsElementAccess(
  records: Record<string, () => void> | undefined,
  key: string,
): void {
  (records ?? {})[key]();
}

export function dropsIdentifierGrouping(box: Box): void {
  // prettier-ignore
  (box).open();
}

export function dropsCallGrouping(): void {
  // prettier-ignore
  (make()).open();
}

export function dropsCalleeGrouping(): void {
  // prettier-ignore
  (makeCallback())();
}

export function dropsNewGrouping(): void {
  // prettier-ignore
  new (holder()).Thing();
}

export function keepsConditionalCalleeGrouping(
  flag: boolean,
  first: () => void,
  second: () => void,
): void {
  (flag ? first : second)();
}
