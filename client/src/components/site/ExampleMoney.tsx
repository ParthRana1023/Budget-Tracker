"use client";

import { createContext, useContext, type ReactNode } from "react";
import { baseCurrency, currencySymbol, formatMoney, inr, inrShort, showTyped, toMajor, toMinor } from "@/lib/money.mjs";

const ExampleMoney = createContext(false);
const account = { baseCurrency, currencySymbol, inr, inrShort, showTyped, toMajor, toMinor };
const example = {
  baseCurrency: () => "INR",
  currencySymbol: () => currencySymbol("INR"),
  inr: (value: number) => formatMoney(value, "indian", "INR"),
  inrShort: (value: number) => inrShort(value, "indian", "INR"),
  showTyped: (value: string) => showTyped(value, "indian"),
  toMajor: (value: number) => toMajor(value, "INR"),
  toMinor: (value: number) => toMinor(value, "INR"),
};

export function ExampleMoneyProvider({ children }: { children: ReactNode }) {
  return <ExampleMoney.Provider value>{children}</ExampleMoney.Provider>;
}

/** The public sample uses INR and the same grouping on the server and in the browser. */
export function useExampleMoney() {
  return useContext(ExampleMoney) ? example : account;
}
