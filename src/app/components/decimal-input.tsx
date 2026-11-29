"use client";

import { useState, type ComponentProps } from "react";

type Props = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "onFocus" | "onBlur"> & {
  value: string;
  onChange: (value: string) => void;
};

export function DecimalInput({ value, onChange, min, max, ...props }: Props) {
  const [focused, setFocused] = useState(false);
  const number = Number(value);
  const rounded = number.toFixed(1);
  const roundedNumber = Number(rounded);
  const withinBounds = (min === undefined || roundedNumber >= Number(min)) &&
    (max === undefined || roundedNumber <= Number(max));
  const display = !focused && value !== "" && Number.isFinite(number) && withinBounds ? rounded : value;

  return <input {...props} type="number" min={min} max={max} step="any" value={display}
    onChange={(event) => {
      setFocused(true);
      onChange(event.target.value);
    }}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />;
}
