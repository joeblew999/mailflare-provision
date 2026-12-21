export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogDataValue = string | number | boolean | null;
export type LogData = Record<string, LogDataValue>;

export interface LogEvent {
  level: LogLevel;
  message: string;
  step?: string;
  instanceSlug?: string;
  data?: LogData;
  timestamp: string;
}

export interface Logger {
  debug(message: string, data?: LogData): void;
  info(message: string, data?: LogData): void;
  warn(message: string, data?: LogData): void;
  error(message: string, data?: LogData): void;
  event(entry: Omit<LogEvent, "timestamp">): void;
}

export class MemoryLogger implements Logger {
  readonly entries: Array<LogEvent> = [];

  debug(message: string, data?: LogData): void {
    this.event({ level: "debug", message, data });
  }

  info(message: string, data?: LogData): void {
    this.event({ level: "info", message, data });
  }

  warn(message: string, data?: LogData): void {
    this.event({ level: "warn", message, data });
  }

  error(message: string, data?: LogData): void {
    this.event({ level: "error", message, data });
  }

  event(entry: Omit<LogEvent, "timestamp">): void {
    this.entries.push({
      ...entry,
      timestamp: new Date().toISOString(),
    });
  }
}
