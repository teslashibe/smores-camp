declare module "bun:test" {
  type Matches = {
    toEqual(expected: unknown): void
    toBe(expected: unknown): void
    toBeUndefined(): void
    toBeDefined(): void
    toBeTruthy(): void
    toHaveLength(length: number): void
    toBeGreaterThan(value: number): void
    toBeGreaterThanOrEqual(value: number): void
    toContain(value: unknown): void
    toThrow(): void
    rejects: { toThrow(): void }
    not: Matches
  }
  export function describe(name: string, run: () => void): void
  export function test(name: string, run: () => void | Promise<void>): void
  export function expect(value: unknown): Matches
  export namespace expect {
    function any(kind: unknown): unknown
  }
  export function mock<T>(value: T): T
  export namespace mock {
    function module(specifier: string, factory: () => unknown): void
  }
}
