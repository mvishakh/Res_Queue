"""Small in-process sliding-window rate limiter for unauthenticated endpoints.

Per API instance (not shared across instances). That is enough to blunt casual abuse of
the public join form; the duplicate-registration check, the party-size cap and the owner's
"self-registration off" switch are the other safeguards.
"""

import threading
import time
from collections import deque

from starlette.requests import Request


def client_ip(request: Request) -> str:
    """The visitor's IP address, in a form a visitor cannot forge.

    Behind Render the request passes through Cloudflare, which sets CF-Connecting-IP to the
    address that actually connected (and overwrites any value the visitor sent). Without it
    (local development) the connection's peer address is used. X-Forwarded-For is never read
    here: a visitor can put any value in it, which would let a script dodge the rate limit.
    """
    cf = request.headers.get("cf-connecting-ip", "").strip()
    if cf:
        return cf
    return request.client.host if request.client else "unknown"


class RateLimiter:
    def __init__(self, max_events: int, window_seconds: float):
        self.max_events = max_events
        self.window = window_seconds
        self._events: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            q = self._events.setdefault(key, deque())
            while q and now - q[0] > self.window:
                q.popleft()
            if len(q) >= self.max_events:
                return False
            q.append(now)
            if len(self._events) > 10_000:  # bound memory: drop keys with no recent events
                for k in [k for k, v in self._events.items() if not v or now - v[-1] > self.window]:
                    del self._events[k]
            return True

    def reset(self) -> None:
        with self._lock:
            self._events.clear()
