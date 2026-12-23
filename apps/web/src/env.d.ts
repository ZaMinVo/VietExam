/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

declare module "*.css";

// Khai báo kiểu tối thiểu cho React & ReactDOM để không cần cài thêm @types/* ngoài ADR 0001.
declare module "react" {
  export type ReactNode =
    | string
    | number
    | boolean
    | null
    | undefined
    | ReactElement
    | readonly ReactNode[];

  export interface ReactElement {
    readonly type: unknown;
    readonly props: Record<string, unknown>;
    readonly key: string | number | null;
  }

  export type Key = string | number;
  export type DependencyList = readonly unknown[];
  export type SetStateAction<S> = S | ((prevState: S) => S);
  export type Dispatch<A> = (value: A) => void;
  export type EffectCallback = () => void | (() => void);

  export type ComponentType<P = Record<string, unknown>> = (props: P) => ReactNode;

  export interface RefObject<T> {
    current: T;
  }

  export interface PropsWithKey {
    key?: Key | null;
  }

  export const Fragment: unique symbol;
  export const StrictMode: ComponentType<{ children?: ReactNode }>;

  export function createElement<P extends object>(
    type: ComponentType<P>,
    props: (P & PropsWithKey) | null,
    ...children: ReactNode[]
  ): ReactElement;
  export function createElement(
    type: string | typeof Fragment,
    props?: Record<string, unknown> | null,
    ...children: ReactNode[]
  ): ReactElement;

  export function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useEffect(effect: EffectCallback, deps?: DependencyList): void;
  export function useCallback<T extends (...args: never[]) => unknown>(
    callback: T,
    deps: DependencyList,
  ): T;
  export function useMemo<T>(factory: () => T, deps: DependencyList): T;
  export function useRef<T>(initialValue: T): RefObject<T>;
}

declare module "react-dom/client" {
  import type { ReactNode } from "react";

  export interface Root {
    render(children: ReactNode): void;
    unmount(): void;
  }

  export function createRoot(container: Element | DocumentFragment): Root;
}
