/**
 * Minimal local typings for the OpenClaw plugin SDK entry point.
 * The host package declares types in exports but ships runtime JS without .d.ts files.
 */
declare module 'openclaw/plugin-sdk/plugin-entry' {
  interface KeyedStoreBackend<T> {
    lookup(key: string): Promise<T | undefined>;
    register(key: string, value: T): Promise<void>;
    registerIfAbsent(key: string, value: T): Promise<boolean>;
  }

  interface PluginLogger {
    debug?: (message: string) => void;
    info?: (message: string) => void;
    warn?: (message: string) => void;
    error?: (message: string) => void;
  }

  interface PluginApi {
    logger?: PluginLogger;
    registrationMode?: string;
    pluginConfig?: Record<string, unknown>;
    runtime: {
      state: {
        openKeyedStoreV2<T>(opts: { namespace: string; maxEntries?: number }): KeyedStoreBackend<T>;
        resolveStateDir(): string;
      };
    };
    lifecycle?: { onDispose?(fn: () => Promise<void> | void): void };
    on(name: string, handler: (event: any, ctx: any) => unknown): void;
    registerTool(factory: unknown, opts?: unknown): void;
    registerCommand(command: unknown): void;
  }

  export function definePluginEntry(entry: {
    id?: string;
    name?: string;
    description?: string;
    register(api: PluginApi): void;
  }): unknown;
}
