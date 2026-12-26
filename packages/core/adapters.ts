export type ComponentRule = {
  shape: "text" | "rect" | "circle" | "ignore";
  width?: string;
  height?: string;
  sizeFromProp?: string;
};
export type Scalar = string | number | boolean | null;
export interface ComponentFacts {
  readonly module: string;
  readonly exportName: string;
  readonly props: Readonly<Record<string, Scalar>>;
  readonly slots: readonly string[];
}
export interface BindingRef {
  readonly field: string;
  readonly local: string;
  readonly present: boolean;
}
export interface QueryFacts {
  readonly source: string;
  readonly exportName: string;
  readonly packageVersion?: string;
  readonly bindings: Readonly<Record<string, BindingRef>>;
  readonly options: Readonly<Record<string, Scalar>>;
}
export interface QueryBinding {
  data: BindingRef;
  loading: BindingRef;
  error: BindingRef;
  missing: "undefined";
  pageSize?: number;
}
export interface OssifyAdapter {
  name: string;
  version: string;
  matchQuery?(facts: QueryFacts): QueryBinding | undefined;
  matchComponent?(facts: ComponentFacts): ComponentRule | undefined;
}
