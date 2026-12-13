import { ValueObject } from "../vo/ValueObject.ts";
import { ErrorCode } from "./AppError.ts";

/** Result of a domain/logic operation without throwing. */
export type LogicResult<T> =
  | { readonly success: true; readonly code: ErrorCode; readonly data?: T }
  | {
      readonly success: false;
      readonly code: ErrorCode;
      readonly message?: string;
    };

/** Builds a successful result. */
export function ok<T>(
  code: ErrorCode = ErrorCode.Success,
  data?: T,
): LogicResult<T> {
  return data === undefined
    ? { success: true, code }
    : { success: true, code, data };
}

/** Builds a failed result. */
export function fail<T = never>(
  code: ErrorCode,
  message?: ValueObject<string> | string,
): LogicResult<T> {
  const text = message instanceof ValueObject ? message.getValue() : message;
  return text === undefined
    ? { success: false, code }
    : { success: false, code, message: text };
}
