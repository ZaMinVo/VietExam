// Only the part of papaparse that core uses; @types/papaparse is not an approved dependency (ADR 0001).
declare module "papaparse" {
  const Papa: {
    parse(
      input: string,
      config: { delimiter: string },
    ): { data: string[][]; errors: { code: string; message: string; row?: number }[] };
  };
  export default Papa;
}
