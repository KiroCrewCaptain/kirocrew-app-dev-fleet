"""Captured CLI output as a reason a person or an agent reads.

A failed ``kirocrew pod`` call (or any captured child output relayed as a reason) can
carry more than its refusal: the logger records the CLI wrote to stderr on the way
(``2026-01-01 10:00:00,123 WARNING kiro_crew.config.loader: ...``), then its own
``pod: <message>`` line, then a raw detail (``Raw systemctl error: ...``). This module
is the one place that turns such text into a reason:

* :func:`is_log_record` tells a logger record by its shape (an optional time, a level
  word, a logger name and a colon), never by its words;
* :func:`reason` drops every logger record and, when the CLI's own refusal line is
  there, starts from it (its ``pod:`` prefix kept: callers match on it). The agent tools
  relay this whole;
* :func:`relayed` is what every site that hands captured text on calls: that reason,
  or, when the text was nothing but logger records, the caller's sentence naming what
  failed. The records themselves are never handed on;
* the page shows its first sentence (:func:`first_sentence`, and the UI's own
  ``splitReason``, which applies the same rule) with the rest behind a closed Details
  disclosure.
"""

from __future__ import annotations

import re

_LEVELS = r"(?:TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|CRITICAL|FATAL)"
_TIME = r"(?:\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\]?|\[?\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\]?)"
_LOGGER = r"[A-Za-z_][\w.\-]*(?:\[\d+\])?"
#: ``[time] LEVEL logger: msg``, ``time - logger - LEVEL - msg``, and ``LEVEL:logger:msg``.
_RECORD_RES = (
    re.compile(rf"^\s*(?:{_TIME}\s+)?\[?{_LEVELS}\]?\s+{_LOGGER}\s*[:\-]\s"),
    re.compile(rf"^\s*{_TIME}\s+(?:-\s+)?{_LOGGER}\s+-\s+{_LEVELS}\s+-\s"),
    re.compile(rf"^\s*{_LEVELS}:{_LOGGER}:"),
    re.compile(rf"^\s*{_TIME}\s+\[?{_LEVELS}\]?\b"),
)
_REFUSAL_PREFIX = re.compile(r"^\s*pod:\s+")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=\S)|\n")
_MAX_SENTENCE = 300


def is_log_record(line: str) -> bool:
    """Whether *line* is a logger record: a time, a level and a logger name, by shape."""
    return any(r.match(line) for r in _RECORD_RES)


def reason(text: object) -> str:
    """*text* without logger records, from the CLI's own ``pod:`` refusal line when there is one.

    Everything before that line is dropped too (a partial progress line, say); the line
    keeps its ``pod:`` prefix, which the page drops when it shows the sentence.
    """
    if not isinstance(text, str):
        return ""
    lines = [ln.rstrip() for ln in text.splitlines() if ln.strip() and not is_log_record(ln)]
    start = next((i for i, ln in enumerate(lines) if _REFUSAL_PREFIX.match(ln)), None)
    if start is not None:
        lines = lines[start:]
    return "\n".join(lines).strip()


def relayed(text: object, failed: str) -> str:
    """The reason to hand on for *text*: :func:`reason`, or *failed* when none is left.

    *failed* is the caller's own sentence naming what failed (``pod ls exited 2``, say),
    used when *text* was empty or made only of logger records. A caller never falls back
    to *text* itself: that would hand on the records this module strips.
    """
    return reason(text) or failed


def first_sentence(text: object) -> str:
    """The first sentence of :func:`reason` of *text*, without ``pod:``, at most 300 characters."""
    whole = _REFUSAL_PREFIX.sub("", reason(text), count=1)
    head = _SENTENCE_END.split(whole, maxsplit=1)[0].strip() if whole else ""
    return head if len(head) <= _MAX_SENTENCE else head[: _MAX_SENTENCE - 1].rstrip() + "\u2026"


__all__ = ("first_sentence", "is_log_record", "reason", "relayed")
