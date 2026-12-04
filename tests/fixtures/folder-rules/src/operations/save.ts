import { store } from "../db/store.js";

export const save = (title: string): string => store(title);
