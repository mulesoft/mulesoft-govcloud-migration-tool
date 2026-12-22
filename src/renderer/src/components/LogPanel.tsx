/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { useEffect, useMemo, useRef, useState, type JSX } from 'react'

export interface LogEntry {
  id: string
  timestamp: number
  level: 'info' | 'error'
  label?: 'source' | 'target'
  message: string
}

function formatLine(entry: LogEntry): string {
  return `${new Date(entry.timestamp).toISOString()} ${entry.level.toUpperCase()}${entry.label ? ` [${entry.label}]` : ''} ${entry.message}`
}

// Subscribes to the main process's 'log:event' push channel from mount, so
// every Anypoint API call made anywhere in the app (any screen) shows up
// here — this is a debug aid, not part of the migration data model. Entries
// are never trimmed; only Clear empties the list.
export default function LogPanel(): JSX.Element {
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const unsubscribe = window.api.onLog((entry) => {
      setEntries((prev) => [...prev, entry])
    })
    return unsubscribe
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries
    return entries.filter((e) => formatLine(e).toLowerCase().includes(q))
  }, [entries, query])

  useEffect(() => {
    if (expanded && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [visible, expanded])

  // Downloads what's currently shown — the full log, or the search matches.
  function download(): void {
    const blob = new Blob([visible.map(formatLine).join('\n') + '\n'], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `api-call-log-${new Date().toISOString().replace(/[:.]/g, '-')}.log`
    a.click()
    URL.revokeObjectURL(url)
  }

  const errorCount = entries.filter((e) => e.level === 'error').length

  return (
    <div className="log-panel">
      <div className="log-panel-bar">
        <button type="button" className="log-panel-toggle" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '▾' : '▸'} API Call Log ({entries.length}
          {errorCount > 0 ? `, ${errorCount} error${errorCount === 1 ? '' : 's'}` : ''})
        </button>
        {expanded && (
          <>
            <input
              type="search"
              className="log-panel-search"
              placeholder="Search logs…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query.trim() && (
              <span className="log-panel-match-count">
                {visible.length} match{visible.length === 1 ? '' : 'es'}
              </span>
            )}
            <button type="button" className="log-panel-clear" disabled={visible.length === 0} onClick={download}>
              Download
            </button>
            <button type="button" className="log-panel-clear" onClick={() => setEntries([])}>
              Clear
            </button>
          </>
        )}
      </div>

      {expanded && (
        <div className="log-panel-list" ref={listRef}>
          {entries.length === 0 && <div className="log-panel-empty">No API calls logged yet.</div>}
          {entries.length > 0 && visible.length === 0 && <div className="log-panel-empty">No matching log entries.</div>}
          {visible.map((entry) => (
            <div key={entry.id} className={`log-entry log-entry-${entry.level}`}>
              <span className="log-entry-time">{new Date(entry.timestamp).toLocaleTimeString()}</span>
              {entry.label && <span className={`log-entry-label log-entry-label-${entry.label}`}>{entry.label}</span>}
              <span className="log-entry-message">{entry.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
