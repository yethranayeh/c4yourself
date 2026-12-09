import { double, operations, value } from "@fixture/lib";

export const doubled = double(value);
export const quadrupled = operations.double(doubled);
