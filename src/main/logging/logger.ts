/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { randomUUID } from 'crypto'
import { BrowserWindow } from 'electron'
import { cleanPath, redact } from './redact'
import { storeRows, type LogRow } from './runLog'

export type LogLevel = 'info' | 'error'

// The HTTP side of an entry (RUN_LOGS_PLAN.md §2.3). path has no query string.
export interface LogHttp {
  method: string
  path: string
  status?: number
  durationMs?: number
  retries?: number
}

export interface LogEntry {
  id: string
  timestamp: number
  level: LogLevel
  label?: 'source' | 'target'
  message: string
  http?: LogHttp
}

export interface LogOptions {
  // Extra text (an error response body): stored in full, shown live cut to 300 chars.
  detail?: string
}

// Stored rows are split, never cut: a message continues in 8 000-char parts, a detail in 1 000-char parts.
const MESSAGE_PART = 8000
const DETAIL_PART = 1000

// Fire-and-forget push to every open renderer window over the 'log:event'
// channel — the log panel subscribes from app start, before any Anypoint
// call can happen, so there's no missed-event window requiring a replay buffer.
function emit(entry: LogEntry): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('log:event', entry)
  }
}

function chunks(text: string, size: number): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size))
  return out.length ? out : ['']
}

// Every entry is redacted here, in main, then both sent live and stored: nothing logged
// is left out of the run log (a line that mustn't be kept mustn't be logged).
function log(level: LogLevel, rawMessage: string, label?: 'source' | 'target', rawHttp?: LogHttp, opts?: LogOptions): void {
  const timestamp = Date.now()
  const message = redact(rawMessage)
  const detail = opts?.detail ? redact(opts.detail) : undefined
  const http = rawHttp ? { ...rawHttp, path: cleanPath(rawHttp.path) } : undefined
  emit({ id: randomUUID(), timestamp, level, label, message: detail ? `${message} — ${detail.slice(0, 300)}` : message, http })
  const texts = [...chunks(message, MESSAGE_PART), ...(detail ? chunks(` — ${detail}`, DETAIL_PART) : [])]
  const rows: LogRow[] = texts.map((text, i) => ({
    ts: new Date(timestamp),
    level,
    orgLabel: label,
    method: http?.method,
    path: http?.path,
    httpStatus: http?.status,
    durationMs: http?.durationMs,
    retries: http?.retries,
    part: i + 1,
    parts: texts.length,
    message: text
  }))
  storeRows(rows)
}

export function logInfo(message: string, label?: 'source' | 'target', http?: LogHttp, opts?: LogOptions): void {
  log('info', message, label, http, opts)
}

export function logError(message: string, label?: 'source' | 'target', http?: LogHttp, opts?: LogOptions): void {
  log('error', message, label, http, opts)
}
