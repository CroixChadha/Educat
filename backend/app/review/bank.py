from __future__ import annotations

from typing import Any

# Each template defines:
# - language, difficulty, title, summary, code (15-45 lines, 1-based line numbers verified by tests)
# - rubric: 4 items with exact 1-based start_line/end_line matching `code`
# - questions: 5 items covering all 5 axes:
#     1. tracing (multiple_choice)
#     2. bug_spotting (line_select -> r1)
#     3. edge_cases (multiple_choice -> r2)
#     4. performance_design (multiple_choice -> r3)
#     5. clarity_security (short_answer -> r4)

CHALLENGE_BANK: list[dict[str, Any]] = [
    # ===================== PYTHON =====================
    {
        "language": "python",
        "difficulty": "beginner",
        "title": "Shopping Cart Discount & VIP Lookup",
        "summary": "Review a shopping cart helper that accumulates items, checks VIP SKUs, and computes a discounted subtotal.",
        "code": (
            "def add_cart_item(sku, price, vip_skus, cart=[]):\n"
            "    cart.append((sku, price))\n"
            "    total = 0.0\n"
            "    for item_sku, item_price in cart:\n"
            "        if item_sku in vip_skus:\n"
            "            total += item_price * 0.85\n"
            "        else:\n"
            "            total += item_price\n"
            "    return cart, total\n"
            "\n"
            "\n"
            "def apply_coupon(subtotal, percent_off):\n"
            "    try:\n"
            "        discount = subtotal * (percent_off / 100)\n"
            "        final_total = subtotal - discount\n"
            "        return round(final_total, 2)\n"
            "    except:\n"
            "        return subtotal\n"
            "\n"
            "\n"
            "def summarize_orders(orders, vip_skus):\n"
            "    results = []\n"
            "    for sku, price in orders:\n"
            "        if sku in vip_skus:\n"
            "            results.append((sku, round(price * 0.85, 2)))\n"
            "        else:\n"
            "            results.append((sku, round(price, 2)))\n"
            "    return results\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 1,
                "end_line": 2,
                "category": "bug",
                "severity": "error",
                "title": "Mutable default list leaks state across calls",
                "explanation": "Using `cart=[]` as a default argument reuses the exact same list object on every call that omits `cart`, leaking previous shoppers' items into new carts.",
                "axis": "bug_spotting",
                "suggested_fix": "Use `cart=None` and initialize `cart = [] if cart is None else list(cart)` inside the function.",
                "keywords": ["mutable", "default", "cart=[]", "shared", "leaks", "none", "list"],
            },
            {
                "id": "r2",
                "start_line": 14,
                "end_line": 16,
                "category": "edge_case",
                "severity": "warning",
                "title": "Unbounded coupon percentage allows negative totals",
                "explanation": "`percent_off` is never clamped or validated to `0..100`, so `percent_off = 150` produces a negative total and negative percentages inflate the charge.",
                "axis": "edge_cases",
                "suggested_fix": "Validate `0 <= percent_off <= 100` (raising ValueError otherwise) and clamp `max(0.0, final_total)`.",
                "keywords": ["negative", "percent", "clamp", "bound", "100", "validate", "edge", "discount"],
            },
            {
                "id": "r3",
                "start_line": 23,
                "end_line": 25,
                "category": "performance",
                "severity": "warning",
                "title": "Linear membership scan in loop causes O(N*M) lookups",
                "explanation": "If `vip_skus` is passed as a list, checking `sku in vip_skus` inside the loop scans all VIP SKUs for every order item.",
                "axis": "performance_design",
                "suggested_fix": "Convert `vip_set = set(vip_skus)` once before the loop so each lookup is O(1).",
                "keywords": ["set", "o(n", "linear", "lookup", "vip_skus", "quadratic", "performance"],
            },
            {
                "id": "r4",
                "start_line": 17,
                "end_line": 18,
                "category": "style",
                "severity": "warning",
                "title": "Bare except swallows unexpected errors silently",
                "explanation": "A bare `except:` catches `KeyboardInterrupt`, `SystemExit`, and programming bugs like `TypeError`, silently returning the un-discounted subtotal.",
                "axis": "clarity_security",
                "suggested_fix": "Catch only specific exceptions like `(TypeError, ValueError)` or validate inputs explicitly and log/raise clearly.",
                "keywords": ["bare", "except", "swallow", "exception", "specific", "typeerror", "valueerror", "silent"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "If `add_cart_item('A', 10.0, [])` is called, followed by `add_cart_item('B', 20.0, [])`, what is the returned `total` on the second call?",
                "options": [
                    "20.0",
                    "30.0",
                    "17.0",
                    "Raises UnboundLocalError",
                ],
                "correct_option_index": 1,
                "expected_summary": "Because `cart=[]` is shared across both calls, the second call sees `[('A', 10.0), ('B', 20.0)]` and returns `30.0`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line in the editor where the shared-state bug between independent calls is introduced.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 1,
                "target_end_line": 2,
                "expected_summary": "Line 1 (`def add_cart_item(..., cart=[]):`) defines a mutable default list that persists across calls.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What happens if `apply_coupon(50.0, 120)` is called?",
                "options": [
                    "It returns 0.0 because totals are clamped.",
                    "It raises a ValueError for invalid percentage.",
                    "It returns -10.0, charging a negative amount.",
                    "It returns 50.0 via the except block.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 2,
                "expected_summary": "Without range validation, `50.0 - 50.0 * 1.2 = -10.0` is returned.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "If `orders` has N items and `vip_skus` is a list of M items, how should `summarize_orders` avoid O(N*M) time?",
                "options": [
                    "Sort `orders` before iterating.",
                    "Convert `vip_skus` into a `set` once before the loop for O(1) lookups.",
                    "Use recursion instead of a for-loop.",
                    "Cache `round()` results in a list.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Converting `vip_skus` to a `set` once makes each membership check O(1), reducing runtime to O(N + M).",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is the error handling on lines 17-18 risky, and how would you rewrite it?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["bare", "except", "specific", "swallow", "valueerror", "typeerror", "validate", "silent"],
                "min_matches": 2,
                "expected_summary": "A bare `except:` silently swallows unexpected errors and system interrupts; replace it with explicit input validation or catch specific exceptions like `(TypeError, ValueError)`.",
            },
        ],
    },
    {
        "language": "python",
        "difficulty": "intermediate",
        "title": "API Rate Limiter & User Lookup",
        "summary": "Review a sliding-window rate limiter coupled with a SQLite user tier lookup.",
        "code": (
            "import sqlite3\n"
            "import time\n"
            "\n"
            "\n"
            "class RateLimiter:\n"
            "    def __init__(self, db_path, window_sec=60):\n"
            "        self.conn = sqlite3.connect(db_path)\n"
            "        self.window_sec = window_sec\n"
            "        self.hits = {}\n"
            "\n"
            "    def get_user_limit(self, username):\n"
            "        query = f\"SELECT max_rpm FROM users WHERE username = '{username}'\"\n"
            "        row = self.conn.execute(query).fetchone()\n"
            "        return row[0] if row else 10\n"
            "\n"
            "    def allow_request(self, username, now=None):\n"
            "        now = now or time.time()\n"
            "        limit = self.get_user_limit(username)\n"
            "        timestamps = self.hits.setdefault(username, [])\n"
            "        for ts in timestamps:\n"
            "            if now - ts > self.window_sec:\n"
            "                timestamps.remove(ts)\n"
            "        if len(timestamps) >= limit:\n"
            "            return False\n"
            "        timestamps.append(now)\n"
            "        return True\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 20,
                "end_line": 22,
                "category": "bug",
                "severity": "error",
                "title": "Mutating list while iterating skips expired timestamps",
                "explanation": "Calling `timestamps.remove(ts)` inside `for ts in timestamps:` shifts indices left and skips every second consecutive expired entry, artificially exhausting the user's quota.",
                "axis": "bug_spotting",
                "suggested_fix": "Use a `collections.deque` and pop from the left while expired, or rebuild with `[ts for ts in timestamps if now - ts <= self.window_sec]`.",
                "keywords": ["mutate", "mutating", "remove", "iterating", "skip", "deque", "loop"],
            },
            {
                "id": "r2",
                "start_line": 17,
                "end_line": 17,
                "category": "edge_case",
                "severity": "warning",
                "title": "Falsy `now=0` check and non-monotonic wall clock",
                "explanation": "Using `now = now or time.time()` treats an explicit `now=0` (or `0.0`) as falsy and overwrites it with wall-clock time, which can also jump backwards on NTP updates.",
                "axis": "edge_cases",
                "suggested_fix": "Check `if now is None: now = time.monotonic()`.",
                "keywords": ["none", "falsy", "0", "monotonic", "clock", "now is none", "ntp"],
            },
            {
                "id": "r3",
                "start_line": 18,
                "end_line": 22,
                "category": "performance",
                "severity": "warning",
                "title": "Per-request DB query plus O(N^2) list removal",
                "explanation": "`list.remove(ts)` inside a loop is O(N^2) under high request volume, and `get_user_limit` hits SQLite on every single request without caching.",
                "axis": "performance_design",
                "suggested_fix": "Use `collections.deque` with `popleft()` for amortized O(1) eviction and cache user limits with a short TTL.",
                "keywords": ["o(n", "quadratic", "deque", "popleft", "cache", "query", "remove"],
            },
            {
                "id": "r4",
                "start_line": 12,
                "end_line": 13,
                "category": "security",
                "severity": "error",
                "title": "SQL injection via f-string interpolation",
                "explanation": "Interpolating `username` directly into the SQL string lets a malicious caller inject arbitrary SQL predicates or bypass rate limits.",
                "axis": "clarity_security",
                "suggested_fix": "Use a parameterized query: `self.conn.execute('SELECT max_rpm FROM users WHERE username = ?', (username,))`.",
                "keywords": ["sql", "injection", "parameter", "parameterized", "placeholder", "bound", "interpolat"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "Suppose `timestamps` is `[10.0, 12.0, 15.0]`, `window_sec = 60`, and `allow_request` runs at `now = 100.0`. What remains in `timestamps` right after the `for` loop (before appending `100.0`)?",
                "options": [
                    "[] (all three expired timestamps removed)",
                    "[12.0] (the second element was skipped during mutation)",
                    "[15.0] (only the last element remains)",
                    "[10.0, 12.0, 15.0] (nothing removed)",
                ],
                "correct_option_index": 1,
                "expected_summary": "Removing `10.0` at index 0 shifts `12.0` into index 0; the iterator advances to index 1 (`15.0`), skipping `12.0`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Select the line where modifying a collection during iteration causes expired entries to be skipped.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 20,
                "target_end_line": 22,
                "expected_summary": "Lines 20-22 call `timestamps.remove(ts)` while iterating over `timestamps`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Why can line 17 (`now = now or time.time()`) misbehave in tests or production?",
                "options": [
                    "`time.time()` returns a string instead of a float.",
                    "`now=0` is falsy so it silently falls back to wall-clock `time.time()`, which can also jump backwards.",
                    "`or` always evaluates `time.time()` even when `now` is truthy.",
                    "It raises TypeError when `now` is None.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Use `if now is None: now = time.monotonic()` so `0` is respected and wall-clock jumps cannot break window math.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "What data structure best replaces `list` + `remove(ts)` for evicting old timestamps in a sliding window?",
                "options": [
                    "A Python `set` iterated in sorted order",
                    "`collections.deque` using `popleft()` while the oldest entry is expired",
                    "A tuple concatenated on each request",
                    "A nested dictionary keyed by millisecond",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Since timestamps are appended in chronological order, `deque.popleft()` evicts expired entries in amortized O(1) time.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Identify the critical security vulnerability in `get_user_limit` (lines 12-13) and explain how to fix it.",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["sql", "injection", "parameter", "placeholder", "?", "bind", "bound"],
                "min_matches": 2,
                "expected_summary": "Line 12 is vulnerable to SQL injection via f-string interpolation; fix it with a parameterized query using `?` placeholders and a tuple argument.",
            },
        ],
    },
    {
        "language": "python",
        "difficulty": "intermediate",
        "title": "Async Profile Cache & Batch Loader",
        "summary": "Review an async cache service that fetches user profiles from an upstream API and caches them in memory.",
        "code": (
            "import asyncio\n"
            "import logging\n"
            "\n"
            "logger = logging.getLogger(__name__)\n"
            "\n"
            "\n"
            "class ProfileCache:\n"
            "    def __init__(self, api_client, api_token):\n"
            "        self.api_client = api_client\n"
            "        self.api_token = api_token\n"
            "        self._cache = {}\n"
            "\n"
            "    async def get_balance(self, user_id):\n"
            "        cached = self._cache.get(user_id)\n"
            "        if cached:\n"
            "            return cached\n"
            "        try:\n"
            "            val = await self.api_client.fetch_balance(user_id, self.api_token)\n"
            "        except Exception as exc:\n"
            "            logger.error(f'Balance fetch failed token={self.api_token}: {exc}')\n"
            "            raise\n"
            "        self._cache[user_id] = val\n"
            "        return val\n"
            "\n"
            "    async def load_many(self, user_ids):\n"
            "        balances = {}\n"
            "        for uid in user_ids:\n"
            "            balances[uid] = await self.get_balance(uid)\n"
            "        return balances\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 14,
                "end_line": 16,
                "category": "bug",
                "severity": "error",
                "title": "Falsy zero balance treated as cache miss",
                "explanation": "`if cached:` treats a valid cached balance of `0` or `0.0` as a cache miss, repeatedly hammering the upstream API for zero-balance users.",
                "axis": "bug_spotting",
                "suggested_fix": "Check `if user_id in self._cache:` (or compare against a sentinel `_MISSING = object()`).",
                "keywords": ["falsy", "zero", "0", "cache miss", "in self._cache", "sentinel", "none"],
            },
            {
                "id": "r2",
                "start_line": 17,
                "end_line": 22,
                "category": "edge_case",
                "severity": "warning",
                "title": "Cache stampede on concurrent requests for same user",
                "explanation": "If 50 coroutines call `get_balance(uid)` concurrently before the first fetch finishes, all 50 miss the cache and fire duplicate upstream API requests.",
                "axis": "edge_cases",
                "suggested_fix": "Deduplicate in-flight requests using a dict of shared `asyncio.Task` / `Future` per `user_id` (singleflight pattern) or per-key lock.",
                "keywords": ["stampede", "concurrent", "duplicate", "lock", "in-flight", "race", "task", "singleflight"],
            },
            {
                "id": "r3",
                "start_line": 26,
                "end_line": 28,
                "category": "performance",
                "severity": "warning",
                "title": "Sequential await in loop serializes independent I/O",
                "explanation": "Awaiting `self.get_balance(uid)` sequentially inside the `for` loop multiplies total latency by `len(user_ids)` instead of fetching concurrently.",
                "axis": "performance_design",
                "suggested_fix": "Use `asyncio.gather(*(self.get_balance(u) for u in unique_ids))` bounded by an `asyncio.Semaphore`.",
                "keywords": ["gather", "sequential", "concurrent", "parallel", "latency", "n+1", "semaphore"],
            },
            {
                "id": "r4",
                "start_line": 20,
                "end_line": 20,
                "category": "security",
                "severity": "error",
                "title": "Sensitive API token leaked into logs",
                "explanation": "Logging `self.api_token` in the error message exposes production credentials in log aggregators and crash reports.",
                "axis": "clarity_security",
                "suggested_fix": "Log only non-sensitive identifiers (`user_id` and error type) and never log secrets or tokens.",
                "keywords": ["token", "secret", "log", "leak", "credential", "sensitive", "redact"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "User `'u1'` has an upstream balance of `0`. How many times is `api_client.fetch_balance` called if `get_balance('u1')` is awaited 3 times in sequence?",
                "options": [
                    "1 time (cached after the first call)",
                    "3 times (0 is falsy so every call misses)",
                    "0 times",
                    "2 times",
                ],
                "correct_option_index": 1,
                "expected_summary": "`if cached:` evaluates to `False` when `cached == 0`, so every call misses the cache and hits the upstream API.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line where a legitimate `0` balance is erroneously treated as a cache miss.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 14,
                "target_end_line": 16,
                "expected_summary": "Line 15 (`if cached:`) treats `0` as falsy instead of checking `if user_id in self._cache:`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What happens when 20 concurrent requests arrive simultaneously for an uncached `user_id`?",
                "options": [
                    "Python's GIL ensures only 1 API request is sent.",
                    "All 20 coroutines miss the cache before any `await` finishes, causing a cache stampede of 20 duplicate upstream calls.",
                    "`self._cache` raises RuntimeError for concurrent mutation.",
                    "19 requests automatically wait on the first coroutine.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Because nothing tracks in-flight fetches across the `await`, all 20 concurrent callers hit the upstream API simultaneously.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "If each upstream call takes 50ms and `load_many` receives 20 uncached unique IDs, how can latency drop from ~1000ms to ~50-100ms?",
                "options": [
                    "Replace `dict` with `list` in `balances`.",
                    "Fetch concurrently using `asyncio.gather` (with a semaphore to cap concurrency).",
                    "Add `await asyncio.sleep(0)` inside the loop.",
                    "Move `balances = {}` to `__init__`.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Using `asyncio.gather` (with a concurrency semaphore) overlaps network waits instead of running them serially.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "What security issue exists on line 20 and how should that log statement be changed?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["token", "secret", "log", "leak", "credential", "redact", "remove"],
                "min_matches": 2,
                "expected_summary": "Line 20 logs the raw `self.api_token` secret; remove the token from the log message and log only `user_id` and error details.",
            },
        ],
    },
    {
        "language": "python",
        "difficulty": "advanced",
        "title": "Token Bucket & Session Key Generator",
        "summary": "Review a thread-shared token bucket and session token allocator intended for a multi-worker backend.",
        "code": (
            "import random\n"
            "import time\n"
            "\n"
            "\n"
            "class SessionGuard:\n"
            "    def __init__(self, capacity=10, refill_rate=1.0):\n"
            "        self.capacity = capacity\n"
            "        self.refill_rate = refill_rate\n"
            "        self.buckets = {}\n"
            "\n"
            "    def issue_token(self, user_id):\n"
            "        raw = random.randint(100000, 999999)\n"
            "        return f'sess_{user_id}_{raw}'\n"
            "\n"
            "    def consume(self, key, cost=1):\n"
            "        now = time.time()\n"
            "        tokens, last_ts = self.buckets.get(key, (self.capacity, now))\n"
            "        elapsed = now - last_ts\n"
            "        tokens = min(self.capacity, tokens + elapsed * self.refill_rate)\n"
            "        if tokens < cost:\n"
            "            return False\n"
            "        self.buckets[key] = (tokens - cost, now)\n"
            "        return True\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 17,
                "end_line": 22,
                "category": "bug",
                "severity": "error",
                "title": "Non-atomic read-modify-write race condition on buckets",
                "explanation": "Two threads calling `consume(key)` concurrently can read the same `tokens` count, both pass `tokens >= cost`, and overwrite each other's update.",
                "axis": "bug_spotting",
                "suggested_fix": "Guard bucket reads and updates with a `threading.Lock` (or per-key lock / atomic Redis Lua script).",
                "keywords": ["race", "atomic", "lock", "thread", "concurrent", "read-modify-write", "overwrite"],
            },
            {
                "id": "r2",
                "start_line": 16,
                "end_line": 19,
                "category": "edge_case",
                "severity": "warning",
                "title": "Wall-clock `time.time()` jump yields negative elapsed time",
                "explanation": "If the system clock steps backward via NTP, `elapsed` becomes negative and subtracts tokens from the bucket, causing spurious rejections.",
                "axis": "edge_cases",
                "suggested_fix": "Use `time.monotonic()` and clamp `elapsed = max(0.0, now - last_ts)`.",
                "keywords": ["monotonic", "negative", "clock", "ntp", "backward", "elapsed", "time.time"],
            },
            {
                "id": "r3",
                "start_line": 9,
                "end_line": 9,
                "category": "performance",
                "severity": "warning",
                "title": "Unbounded `self.buckets` dict leaks memory indefinitely",
                "explanation": "Every distinct key ever seen is stored forever in `self.buckets` with no TTL eviction or max-size bound, causing eventual OOM under rotating IPs.",
                "axis": "performance_design",
                "suggested_fix": "Evict idle entries (e.g. LRU/TTL cache with `max_entries`) once buckets refill to full capacity.",
                "keywords": ["memory", "leak", "unbounded", "evict", "ttl", "lru", "oom", "grow"],
            },
            {
                "id": "r4",
                "start_line": 11,
                "end_line": 13,
                "category": "security",
                "severity": "error",
                "title": "Predictable non-cryptographic session token",
                "explanation": "`random.randint(100000, 999999)` uses Mersenne Twister (not CSPRNG) and only ~20 bits of entropy, making session tokens trivial to brute-force or predict.",
                "axis": "clarity_security",
                "suggested_fix": "Use `secrets.token_urlsafe(32)` from Python's `secrets` module for cryptographically secure high-entropy tokens.",
                "keywords": ["secrets", "crypto", "csprng", "predictable", "entropy", "random", "brute", "token_urlsafe"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "A bucket starts with `capacity=10`, `refill_rate=1.0`, and `last_ts=1000`. If an NTP step moves `time.time()` back to `990`, what does `tokens` become on line 19?",
                "options": [
                    "10.0 (clamped at capacity)",
                    "0.0 (negative elapsed subtracts 10 tokens)",
                    "20.0",
                    "Raises ValueError",
                ],
                "correct_option_index": 1,
                "expected_summary": "`elapsed = 990 - 1000 = -10`, so `tokens = min(10, 10 + (-10)) = 0.0`, unexpectedly emptying the bucket.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line range where concurrent threads perform an unsynchronized check-then-update on `self.buckets`.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 17,
                "target_end_line": 22,
                "expected_summary": "Lines 17-22 read, check, and write `self.buckets[key]` without holding a lock.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Which clock change prevents backward time jumps from corrupting token refill calculations?",
                "options": [
                    "Replace `time.time()` with `datetime.utcnow().timestamp()`.",
                    "Replace `time.time()` with `time.monotonic()` and clamp `elapsed >= 0`.",
                    "Round `now` to the nearest integer.",
                    "Call `abs(now - last_ts)`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "`time.monotonic()` never moves backward on system clock adjustments.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "In production with millions of transient client IPs, what operational failure will `SessionGuard` hit over days?",
                "options": [
                    "CPU starvation from floating-point division",
                    "Unbounded memory growth (OOM) because `self.buckets` never evicts idle keys",
                    "Integer overflow on `capacity`",
                    "File descriptor exhaustion",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "`self.buckets` keeps every key forever; add TTL/LRU eviction for idle entries.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is `issue_token` (lines 11-13) insecure for authentication, and what should replace it?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["secrets", "predictable", "entropy", "csprng", "crypto", "token_urlsafe", "random", "brute"],
                "min_matches": 2,
                "expected_summary": "`random.randint` is non-cryptographic and has tiny entropy (6 digits); replace it with `secrets.token_urlsafe(32)`.",
            },
        ],
    },
    # ===================== TYPESCRIPT =====================
    {
        "language": "typescript",
        "difficulty": "beginner",
        "title": "User Directory Search & Sorting Helper",
        "summary": "Review a TypeScript utility that filters users by query, excludes blocked IDs, and returns sorted results.",
        "code": (
            "interface User {\n"
            "  id: string;\n"
            "  name: string;\n"
            "  email?: string;\n"
            "}\n"
            "\n"
            "export function filterAndSortUsers(\n"
            "  users: User[],\n"
            "  query: string,\n"
            "  blockedIds: string[]\n"
            "): User[] {\n"
            "  const q = query.toLowerCase();\n"
            "  const sorted = users.sort((a, b) => a.name.localeCompare(b.name));\n"
            "  return sorted.filter((u: any) => {\n"
            "    if (blockedIds.includes(u.id)) {\n"
            "      return false;\n"
            "    }\n"
            "    return (\n"
            "      u.name.toLowerCase().includes(q) ||\n"
            "      u.email.toLowerCase().includes(q)\n"
            "    );\n"
            "  });\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 13,
                "end_line": 13,
                "category": "bug",
                "severity": "error",
                "title": "`Array.prototype.sort` mutates caller's `users` array in place",
                "explanation": "`users.sort(...)` reorders the input array directly, causing unexpected side effects in React state or shared caller arrays.",
                "axis": "bug_spotting",
                "suggested_fix": "Copy first via `[...users].sort(...)` or filter first and then sort the new filtered array.",
                "keywords": ["mutate", "mutates", "in-place", "in place", "sort", "copy", "spread"],
            },
            {
                "id": "r2",
                "start_line": 19,
                "end_line": 20,
                "category": "edge_case",
                "severity": "error",
                "title": "Optional `u.email` throws TypeError when undefined",
                "explanation": "`email?: string` is optional, so calling `u.email.toLowerCase()` crashes at runtime whenever a user has no email (hidden by the `u: any` cast).",
                "axis": "edge_cases",
                "suggested_fix": "Use optional chaining: `(u.email?.toLowerCase().includes(q) ?? false)`.",
                "keywords": ["email", "undefined", "null", "optional", "typeerror", "crash", "chaining"],
            },
            {
                "id": "r3",
                "start_line": 14,
                "end_line": 16,
                "category": "performance",
                "severity": "warning",
                "title": "`blockedIds.includes` inside filter is O(N*M) and sorting runs before filtering",
                "explanation": "Checking `blockedIds.includes(u.id)` linearly for every user is O(N*M), and sorting the full array before filtering wastes comparisons on excluded users.",
                "axis": "performance_design",
                "suggested_fix": "Build `const blocked = new Set(blockedIds)` before filtering, and filter before sorting.",
                "keywords": ["set", "o(n", "includes", "filter", "before", "sort", "linear"],
            },
            {
                "id": "r4",
                "start_line": 14,
                "end_line": 14,
                "category": "style",
                "severity": "warning",
                "title": "Explicit `any` annotation disables TypeScript null-safety checks",
                "explanation": "Typing `(u: any)` defeats `strictNullChecks`, masking the `u.email` undefined crash that TypeScript would otherwise catch at compile time.",
                "axis": "clarity_security",
                "suggested_fix": "Remove `: any` so TypeScript infers `u: User` and enforces safe optional property access.",
                "keywords": ["any", "type", "safety", "strict", "compile", "infer", "user"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "Given `const list = [{ id: '1', name: 'Zoe' }, { id: '2', name: 'Ada', email: 'a@x.com' }]`, what happens when `filterAndSortUsers(list, 'ada', [])` runs?",
                "options": [
                    "Returns `[Ada]` without modifying `list`.",
                    "Mutates `list` in place AND throws TypeError on `Zoe`'s undefined `email`.",
                    "Returns `[]` safely.",
                    "Throws RangeError inside `localeCompare`.",
                ],
                "correct_option_index": 1,
                "expected_summary": "`users.sort` mutates `list` first, then evaluating `u.email.toLowerCase()` for `Zoe` throws `TypeError` because `email` is undefined.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line that mutates the caller's input array in place.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 13,
                "target_end_line": 13,
                "expected_summary": "Line 13 calls `users.sort(...)` directly on the caller's array instead of sorting a copy.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Why does `u.email.toLowerCase()` fail at runtime for some valid `User` objects?",
                "options": [
                    "`toLowerCase()` is not available on strings in TypeScript.",
                    "`email` is declared optional (`email?: string`) and can be `undefined`.",
                    "`localeCompare` strips the `email` field.",
                    "`blockedIds.includes` coerces `email` to a number.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Because `email?: string` is optional, accessing `.toLowerCase()` without optional chaining throws a `TypeError`.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "Which pair of optimizations best improves time complexity for large `users` and `blockedIds`?",
                "options": [
                    "Convert `blockedIds` to a `Set` and filter BEFORE sorting.",
                    "Sort `blockedIds` and call `JSON.stringify(u)`.",
                    "Use `forEach` instead of `filter`.",
                    "Replace `localeCompare` with `==`.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 0,
                "expected_summary": "A `Set` makes blocked lookups O(1), and filtering before sorting shrinks the array passed to O(K log K) sort.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why did TypeScript fail to warn about the `u.email` crash on line 20, and how should line 14 be fixed?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["any", "type", "remove", "infer", "optional", "email", "strict"],
                "min_matches": 2,
                "expected_summary": "Annotating `(u: any)` bypassed TypeScript's type checking; removing `: any` lets TypeScript infer `User` and catch the optional `email` access.",
            },
        ],
    },
    {
        "language": "typescript",
        "difficulty": "intermediate",
        "title": "Polling Status Controller & HTML Banner",
        "summary": "Review a browser status poller that refreshes metrics on an interval and renders a status banner.",
        "code": (
            "export function createStatusPoller(\n"
            "  endpoint: string,\n"
            "  bannerEl: HTMLElement,\n"
            "  onTick: (count: number) => void\n"
            ") {\n"
            "  let tickCount = 0;\n"
            "  const seenIds: string[] = [];\n"
            "\n"
            "  async function pollOnce(snapshotCount: number) {\n"
            "    const res = await fetch(endpoint);\n"
            "    const data = await res.json();\n"
            "    for (const item of data.events) {\n"
            "      if (!seenIds.includes(item.id)) {\n"
            "        seenIds.push(item.id);\n"
            "      }\n"
            "    }\n"
            "    bannerEl.innerHTML = `<strong>${data.statusText}</strong>`;\n"
            "    tickCount = snapshotCount + 1;\n"
            "    onTick(tickCount);\n"
            "  }\n"
            "\n"
            "  const initial = tickCount;\n"
            "  setInterval(() => {\n"
            "    pollOnce(initial);\n"
            "  }, 3000);\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 22,
                "end_line": 25,
                "category": "bug",
                "severity": "error",
                "title": "Stale closure passes `initial` (0) on every interval tick",
                "explanation": "`const initial = tickCount` captures `0` once, so `pollOnce(initial)` sets `tickCount = 0 + 1 = 1` forever instead of incrementing.",
                "axis": "bug_spotting",
                "suggested_fix": "Increment `tickCount += 1` directly inside `pollOnce` instead of passing a stale snapshot.",
                "keywords": ["stale", "closure", "initial", "tickcount", "always 1", "increment", "interval"],
            },
            {
                "id": "r2",
                "start_line": 23,
                "end_line": 25,
                "category": "edge_case",
                "severity": "warning",
                "title": "No cleanup handle or AbortController leaks interval and overlaps fetches",
                "explanation": "`setInterval` ID is never returned or cleared, and slow network responses can overlap and resolve out of order or after unmount.",
                "axis": "edge_cases",
                "suggested_fix": "Return a `stop()` cleanup function that calls `clearInterval` and aborts in-flight requests via `AbortController`, and check `res.ok`.",
                "keywords": ["cleanup", "clearinterval", "leak", "abort", "overlap", "unmount", "res.ok"],
            },
            {
                "id": "r3",
                "start_line": 12,
                "end_line": 16,
                "category": "performance",
                "severity": "warning",
                "title": "Unbounded array `.includes()` deduplication degrades to O(N^2)",
                "explanation": "`seenIds` grows unbounded across every poll, and `seenIds.includes(item.id)` linearly scans the entire history for each incoming event.",
                "axis": "performance_design",
                "suggested_fix": "Use a bounded `Set<string>` (evicting oldest entries past a cap) for O(1) deduplication.",
                "keywords": ["set", "o(n", "includes", "unbounded", "dedup", "quadratic", "seenids"],
            },
            {
                "id": "r4",
                "start_line": 17,
                "end_line": 17,
                "category": "security",
                "severity": "error",
                "title": "DOM XSS via unsanitized `innerHTML` assignment",
                "explanation": "Injecting remote `data.statusText` directly into `bannerEl.innerHTML` allows arbitrary script execution if the API response contains HTML/JS.",
                "axis": "clarity_security",
                "suggested_fix": "Create a `<strong>` element and set `strong.textContent = data.statusText` (never interpolate untrusted data into `innerHTML`).",
                "keywords": ["xss", "innerhtml", "textcontent", "sanitize", "injection", "script", "dom"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "After 5 successful interval ticks, what sequence of values has been passed to `onTick`?",
                "options": [
                    "1, 2, 3, 4, 5",
                    "1, 1, 1, 1, 1",
                    "0, 1, 2, 3, 4",
                    "0, 0, 0, 0, 0",
                ],
                "correct_option_index": 1,
                "expected_summary": "`initial` stays `0`, so every tick computes `tickCount = 0 + 1 = 1`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Select the lines where a stale closure prevents `tickCount` from advancing past 1.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 22,
                "target_end_line": 25,
                "expected_summary": "Lines 22-25 capture `const initial = tickCount` once and pass `initial` into `pollOnce` on every tick.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What lifecycle bug occurs when the UI view hosting this poller unmounts?",
                "options": [
                    "JavaScript garbage-collects the interval immediately.",
                    "The interval keeps firing forever with no `clearInterval` or `AbortController` cleanup, leaking memory and updating detached DOM.",
                    "`fetch` automatically cancels on unmount.",
                    "`seenIds` resets to empty.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Without returning a cleanup function to `clearInterval` and abort in-flight fetches, the timer leaks indefinitely.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "How does `seenIds` (lines 12-16) behave after hours of polling thousands of events?",
                "options": [
                    "Constant O(1) time per event.",
                    "Both memory and per-poll CPU degrade linearly/quadratically because `seenIds` is an unbounded array searched via `.includes()`.",
                    "`push` automatically deduplicates strings.",
                    "V8 converts arrays over 100 items to a Set.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Use a size-bounded `Set<string>` for O(1) lookups and bounded memory.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Explain the security risk on line 17 (`bannerEl.innerHTML = ...`) and how to fix it safely.",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["xss", "innerhtml", "textcontent", "script", "sanitize", "escape", "dom"],
                "min_matches": 2,
                "expected_summary": "Assigning remote `data.statusText` to `innerHTML` enables DOM XSS; build the `<strong>` element safely and assign `textContent` instead.",
            },
        ],
    },
    {
        "language": "typescript",
        "difficulty": "intermediate",
        "title": "JWT Auth Middleware & Revocation Check",
        "summary": "Review an Express-style authentication middleware that parses a Bearer token, checks expiration, and blocks revoked tokens.",
        "code": (
            "interface Request { headers: Record<string, string | undefined>; user?: any }\n"
            "interface Response { status(code: number): { json(body: unknown): void } }\n"
            "\n"
            "export function requireAuth(\n"
            "  jwtLib: { decode(t: string): any; verify(t: string, s: string): any },\n"
            "  revokedTokens: string[],\n"
            "  secret: string\n"
            ") {\n"
            "  return (req: Request, res: Response, next: () => void) => {\n"
            "    const header = req.headers['authorization'] || '';\n"
            "    const token = header.replace('Bearer ', '');\n"
            "    if (!token || revokedTokens.includes(token)) {\n"
            "      res.status(401).json({ error: 'Unauthorized' });\n"
            "    }\n"
            "    const payload = jwtLib.decode(token);\n"
            "    if (payload && payload.exp < Date.now()) {\n"
            "      return res.status(401).json({ error: 'Expired' });\n"
            "    }\n"
            "    req.user = payload;\n"
            "    next();\n"
            "  };\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 12,
                "end_line": 14,
                "category": "bug",
                "severity": "error",
                "title": "Missing `return` after 401 response falls through to `next()`",
                "explanation": "When a token is missing or revoked, `res.status(401).json(...)` executes without `return`, so control falls through and still invokes `next()` on the protected route!",
                "axis": "bug_spotting",
                "suggested_fix": "Add `return` before `res.status(401).json(...)` so unauthorized requests terminate immediately.",
                "keywords": ["return", "fall through", "fallthrough", "next", "401", "continues", "bypass"],
            },
            {
                "id": "r2",
                "start_line": 16,
                "end_line": 17,
                "category": "edge_case",
                "severity": "error",
                "title": "JWT `exp` (seconds) compared directly to `Date.now()` (milliseconds)",
                "explanation": "Standard JWT `exp` claims are Unix seconds (~1.7e9) while `Date.now()` returns milliseconds (~1.7e12), so every valid token appears expired (and null `payload` skips the check).",
                "axis": "edge_cases",
                "suggested_fix": "Compare `payload.exp * 1000 <= Date.now()` (or rely on `jwtLib.verify` which validates `exp` and null payloads automatically).",
                "keywords": ["seconds", "milliseconds", "exp", "date.now", "1000", "expired", "unit"],
            },
            {
                "id": "r3",
                "start_line": 12,
                "end_line": 12,
                "category": "performance",
                "severity": "warning",
                "title": "Linear `revokedTokens.includes(token)` scan on every request",
                "explanation": "Scanning an array of revoked JWTs linearly on every authenticated HTTP request slows down as revocations accumulate.",
                "axis": "performance_design",
                "suggested_fix": "Store revoked token IDs (`jti`) in a `Set<string>` or Redis set with TTL matching token expiry.",
                "keywords": ["set", "linear", "o(n", "revoked", "includes", "redis", "jti"],
            },
            {
                "id": "r4",
                "start_line": 15,
                "end_line": 15,
                "category": "security",
                "severity": "error",
                "title": "`jwtLib.decode` trusts unsigned/forged tokens instead of `verify`",
                "explanation": "`decode()` only base64-decodes the payload without verifying the cryptographic signature against `secret`, allowing anyone to forge an admin JWT.",
                "axis": "clarity_security",
                "suggested_fix": "Call `jwtLib.verify(token, secret)` inside a `try/catch` and reject with 401 on verification failure.",
                "keywords": ["verify", "decode", "signature", "forge", "unsigned", "secret", "cryptographic"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "A request arrives with NO `Authorization` header (`token === ''`). Assuming `jwtLib.decode('')` returns `null`, what happens?",
                "options": [
                    "Middleware stops after sending 401.",
                    "Middleware sends 401, does NOT return, skips the `if (payload && ...)` check, and STILL calls `next()`!",
                    "Middleware returns 401 with `{ error: 'Expired' }`.",
                    "Middleware throws a ReferenceError.",
                ],
                "correct_option_index": 1,
                "expected_summary": "Because line 13 lacks `return` and `payload` is `null`, execution continues past line 18 and calls `next()`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line where a missing `return` lets revoked or missing tokens fall through to `next()`.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 12,
                "target_end_line": 14,
                "expected_summary": "Line 13 calls `res.status(401).json(...)` without `return`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Why does line 16 (`payload.exp < Date.now()`) reject valid, freshly minted JWTs?",
                "options": [
                    "`Date.now()` returns seconds while `exp` is in milliseconds.",
                    "JWT `exp` is in Unix seconds while `Date.now()` is in milliseconds (1000x larger).",
                    "`payload.exp` is a string.",
                    "The `<` operator should be `>`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "`payload.exp` is in seconds while `Date.now()` is in milliseconds, so `exp < Date.now()` is always true.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "How should revoked token checks be structured for high-throughput APIs?",
                "options": [
                    "Keep `revokedTokens` as a sorted array and use `.includes()`.",
                    "Index revoked `jti` values in a `Set` or TTL-backed Redis set for O(1) lookup and automatic expiry.",
                    "Re-read revoked tokens from disk on every request.",
                    "Decode every revoked token before comparing.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "A `Set` or Redis set keyed by `jti` with TTL gives O(1) lookups and prevents unbounded growth.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is line 15 (`jwtLib.decode(token)`) a severe authentication bypass, and what is the fix?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["verify", "signature", "decode", "forge", "unsigned", "secret", "try"],
                "min_matches": 2,
                "expected_summary": "`decode()` does not verify the JWT signature, so attackers can forge any payload; replace it with `jwtLib.verify(token, secret)` wrapped in try/catch.",
            },
        ],
    },
    {
        "language": "typescript",
        "difficulty": "advanced",
        "title": "Concurrent Job Queue & Config Merger",
        "summary": "Review an async concurrency-limited job runner with dynamic configuration merging.",
        "code": (
            "type Job = { id: string; run: () => Promise<void>; overrides?: Record<string, any> };\n"
            "\n"
            "export class JobRunner {\n"
            "  private queue: Job[] = [];\n"
            "  private active = 0;\n"
            "  public config: Record<string, any> = { retries: 2 };\n"
            "\n"
            "  constructor(private concurrency: number) {}\n"
            "\n"
            "  enqueue(job: Job) {\n"
            "    if (job.overrides) {\n"
            "      for (const [k, v] of Object.entries(job.overrides)) {\n"
            "        this.config[k] = v;\n"
            "      }\n"
            "    }\n"
            "    this.queue.push(JSON.parse(JSON.stringify(job)));\n"
            "    this.drain();\n"
            "  }\n"
            "\n"
            "  private async drain() {\n"
            "    while (this.active < this.concurrency && this.queue.length > 0) {\n"
            "      const next = this.queue.shift()!;\n"
            "      this.active += 1;\n"
            "      await next.run();\n"
            "      this.active -= 1;\n"
            "    }\n"
            "  }\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 23,
                "end_line": 25,
                "category": "bug",
                "severity": "error",
                "title": "`active` counter leaks on rejected job and `await` serializes the loop",
                "explanation": "If `next.run()` rejects, `this.active -= 1` never runs (deadlocking the runner once `active === concurrency`), and `await` inside the `while` loop prevents launching jobs concurrently.",
                "axis": "bug_spotting",
                "suggested_fix": "Launch `next.run().finally(() => { this.active--; this.drain(); })` without blocking the `while` loop, and catch rejections safely.",
                "keywords": ["finally", "reject", "throw", "active", "deadlock", "decrement", "await", "serial"],
            },
            {
                "id": "r2",
                "start_line": 16,
                "end_line": 16,
                "category": "edge_case",
                "severity": "error",
                "title": "`JSON.parse(JSON.stringify(job))` strips the `run` function",
                "explanation": "JSON serialization silently drops function properties, so `next.run` becomes `undefined` and throws `TypeError: next.run is not a function`.",
                "axis": "edge_cases",
                "suggested_fix": "Shallow-copy `{ ...job, overrides: job.overrides ? { ...job.overrides } : undefined }` without JSON round-tripping functions.",
                "keywords": ["json", "function", "strip", "undefined", "run", "stringify", "drop"],
            },
            {
                "id": "r3",
                "start_line": 22,
                "end_line": 22,
                "category": "performance",
                "severity": "warning",
                "title": "`Array.shift()` is O(N) per dequeue on large queues",
                "explanation": "Calling `this.queue.shift()` shifts every remaining element on every job dispatch, turning a burst of N enqueued jobs into O(N^2) work.",
                "axis": "performance_design",
                "suggested_fix": "Use a head-index pointer / circular ring buffer or linked queue for O(1) dequeue.",
                "keywords": ["shift", "o(n", "ring", "pointer", "head", "queue", "dequeue"],
            },
            {
                "id": "r4",
                "start_line": 11,
                "end_line": 15,
                "category": "security",
                "severity": "error",
                "title": "Prototype pollution & global config mutation from untrusted `overrides`",
                "explanation": "Copying arbitrary keys from `job.overrides` onto `this.config` allows `__proto__`/`constructor` pollution and lets one job corrupt global config for all others.",
                "axis": "clarity_security",
                "suggested_fix": "Use a null-prototype object or `Map`, whitelist allowed config keys, and scope overrides per-job instead of mutating shared `this.config`.",
                "keywords": ["proto", "prototype", "pollution", "whitelist", "allowlist", "shared", "mutate"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "What immediately happens when `enqueue({ id: 'j1', run: async () => {} })` executes?",
                "options": [
                    "The job runs to completion and `active` returns to 0.",
                    "`JSON.parse(JSON.stringify(job))` drops `run`, so `next.run()` throws TypeError and `this.active` stays stuck at 1.",
                    "It runs twice concurrently.",
                    "`this.queue` remains empty.",
                ],
                "correct_option_index": 1,
                "expected_summary": "`JSON.stringify` omits functions, so `next.run` is `undefined`, throwing before `this.active -= 1` is reached.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines in `drain()` where a failing job leaks `this.active` and prevents concurrent execution.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 23,
                "target_end_line": 25,
                "expected_summary": "Lines 23-25 await `next.run()` inline without `try/finally`, leaking `this.active` on error and serializing execution.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Why does line 16 (`JSON.parse(JSON.stringify(job))`) break `Job` objects?",
                "options": [
                    "It converts `id` to a number.",
                    "JSON serialization silently omits function properties like `run`.",
                    "It freezes the object.",
                    "It only works on arrays.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "`JSON.stringify` drops methods/functions, leaving `next.run === undefined`.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "Why is `this.queue.shift()` (line 22) a bottleneck when 50,000 jobs are queued?",
                "options": [
                    "`shift()` copies the array onto disk.",
                    "`shift()` re-indexes all remaining elements in O(N) time, making N dequeues O(N^2).",
                    "`shift()` blocks the event loop for 1 second.",
                    "`shift()` sorts the array.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Use a head pointer or ring buffer so each dequeue is O(1).",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "What security and isolation risks exist in lines 11-15 when merging `job.overrides` into `this.config`?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["prototype", "proto", "pollution", "whitelist", "allowlist", "global", "shared", "mutate"],
                "min_matches": 2,
                "expected_summary": "Copying arbitrary keys risks prototype pollution (`__proto__`/`constructor`) and leaks per-job overrides into shared global config; whitelist keys and keep overrides per-job.",
            },
        ],
    },
    # ===================== JAVASCRIPT =====================
    {
        "language": "javascript",
        "difficulty": "beginner",
        "title": "Invoice Subtotal & Catalog Pricer",
        "summary": "Review a JavaScript checkout utility that computes order totals, averages, and catalog prices.",
        "code": (
            "function calculateOrderSummary(items, catalog, shippingInput) {\n"
            "  total = 0;\n"
            "  const lineItems = items.map((item) => {\n"
            "    const product = catalog.find((p) => p.sku === item.sku);\n"
            "    const unitPrice = product ? product.price : 0;\n"
            "    const subtotal = unitPrice * item.qty;\n"
            "    total += subtotal;\n"
            "    return { sku: item.sku, subtotal };\n"
            "  });\n"
            "\n"
            "  const grandTotal = total + shippingInput;\n"
            "  const averageItemCost = total / items.length;\n"
            "  return {\n"
            "    lineItems,\n"
            "    grandTotal,\n"
            "    averageItemCost,\n"
            "  };\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 11,
                "end_line": 11,
                "category": "bug",
                "severity": "error",
                "title": "String concatenation when `shippingInput` comes from form input",
                "explanation": "If `shippingInput` is a string like `'5.00'`, `total + shippingInput` coerces `total` to a string and produces `'255.00'` instead of `30`.",
                "axis": "bug_spotting",
                "suggested_fix": "Parse and validate `const shipping = Number(shippingInput)` and verify `Number.isFinite(shipping)` before adding.",
                "keywords": ["string", "concat", "number", "coerce", "shipping", "type", "parse"],
            },
            {
                "id": "r2",
                "start_line": 12,
                "end_line": 12,
                "category": "edge_case",
                "severity": "warning",
                "title": "Empty `items` array produces `NaN` average via `0 / 0`",
                "explanation": "When `items` is empty, `items.length` is `0`, so `0 / 0` evaluates to `NaN` and propagates into UI/JSON output.",
                "axis": "edge_cases",
                "suggested_fix": "Guard with `const averageItemCost = items.length > 0 ? total / items.length : 0;`.",
                "keywords": ["empty", "nan", "zero", "division", "0 / 0", "length"],
            },
            {
                "id": "r3",
                "start_line": 3,
                "end_line": 5,
                "category": "performance",
                "severity": "warning",
                "title": "`catalog.find()` inside `items.map()` creates O(N*M) lookup cost",
                "explanation": "Searching the entire `catalog` array for every item in the cart scales quadratically as catalog size grows.",
                "axis": "performance_design",
                "suggested_fix": "Index `const priceBySku = new Map(catalog.map((p) => [p.sku, p.price]))` once before mapping.",
                "keywords": ["map", "o(n", "find", "quadratic", "lookup", "index", "linear"],
            },
            {
                "id": "r4",
                "start_line": 2,
                "end_line": 2,
                "category": "style",
                "severity": "error",
                "title": "Undeclared `total = 0` leaks an implicit global variable",
                "explanation": "Omitting `let` creates `globalThis.total` in sloppy mode (causing cross-request corruption) and throws a `ReferenceError` in strict mode.",
                "axis": "clarity_security",
                "suggested_fix": "Declare `let total = 0;` locally (and enable `'use strict'` / ES modules).",
                "keywords": ["global", "let", "undeclared", "strict", "leak", "variable", "total"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "If `total` is `40` and `shippingInput` is `'5.50'`, what is `grandTotal` on line 11?",
                "options": [
                    "45.5",
                    "'405.50'",
                    "NaN",
                    "40",
                ],
                "correct_option_index": 1,
                "expected_summary": "The `+` operator performs string concatenation when either operand is a string, yielding `'405.50'`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line where unparsed form input can silently trigger string concatenation instead of addition.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 11,
                "target_end_line": 11,
                "expected_summary": "Line 11 (`total + shippingInput`) concatenates if `shippingInput` is a string.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What is `averageItemCost` when `items` is `[]`?",
                "options": [
                    "0",
                    "Infinity",
                    "NaN",
                    "null",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 2,
                "expected_summary": "`0 / 0` evaluates to `NaN` in JavaScript.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "How can product lookup inside `items.map` (line 4) be reduced from O(N*M) to O(N + M)?",
                "options": [
                    "Build a `Map` keyed by `sku` before `items.map`.",
                    "Replace `.find()` with `.filter()[0]`.",
                    "Call `.reverse()` on `catalog`.",
                    "Use `var` instead of `const`.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 0,
                "expected_summary": "Indexing `catalog` into a `Map` once makes each SKU lookup O(1).",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "What bug is hidden on line 2 (`total = 0;`) and how does it behave in strict vs. sloppy mode?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["global", "let", "strict", "referenceerror", "undeclared", "leak"],
                "min_matches": 2,
                "expected_summary": "Missing `let` creates an implicit global variable in sloppy mode (leaking state) and throws `ReferenceError` in strict mode; declare `let total = 0;`.",
            },
        ],
    },
    {
        "language": "javascript",
        "difficulty": "intermediate",
        "title": "Event Bus & Dynamic Filter Evaluator",
        "summary": "Review a lightweight publish/subscribe event bus supporting dynamic filter predicates and debounced dispatch.",
        "code": (
            "class EventBus {\n"
            "  constructor() {\n"
            "    this.handlers = {};\n"
            "    this.timer = null;\n"
            "  }\n"
            "\n"
            "  on(event, fn, filterExpr) {\n"
            "    if (!this.handlers[event]) this.handlers[event] = [];\n"
            "    const predicate = filterExpr ? new Function('payload', `return ${filterExpr}`) : null;\n"
            "    this.handlers[event].push({ fn, predicate });\n"
            "  }\n"
            "\n"
            "  off(event, fn) {\n"
            "    const list = this.handlers[event] || [];\n"
            "    const idx = list.findIndex((h) => h.fn === fn);\n"
            "    if (idx !== -1) list.splice(idx, 1);\n"
            "  }\n"
            "\n"
            "  emit(event, payload) {\n"
            "    const list = this.handlers[event] || [];\n"
            "    for (let i = 0; i < list.length; i++) {\n"
            "      const { fn, predicate } = list[i];\n"
            "      if (!predicate || predicate(payload)) fn(payload);\n"
            "    }\n"
            "  }\n"
            "\n"
            "  emitDebounced(event, payload, delayMs) {\n"
            "    this.timer = setTimeout(() => this.emit(event, payload), delayMs);\n"
            "  }\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 27,
                "end_line": 29,
                "category": "bug",
                "severity": "error",
                "title": "`emitDebounced` never clears previous timer, firing every call",
                "explanation": "`clearTimeout(this.timer)` is missing before setting a new timer, so every call schedules another timer and fires instead of debouncing (and a single `this.timer` conflicts across different event names).",
                "axis": "bug_spotting",
                "suggested_fix": "Store timers per event in a `Map` and call `clearTimeout(timers.get(event))` before scheduling a new timeout.",
                "keywords": ["cleartimeout", "timer", "debounce", "clear", "fires", "every", "map"],
            },
            {
                "id": "r2",
                "start_line": 21,
                "end_line": 24,
                "category": "edge_case",
                "severity": "warning",
                "title": "Unsubscribing inside a listener skips the next handler during `emit`",
                "explanation": "If a handler calls `bus.off(event, self)` during `emit`, `list.splice(idx, 1)` shifts later handlers left while `i++` skips the immediately following listener.",
                "axis": "edge_cases",
                "suggested_fix": "Iterate over a shallow snapshot (`for (const entry of [...list])`) or store handlers in a `Set`.",
                "keywords": ["splice", "unsubscribe", "off", "skip", "snapshot", "copy", "mutate", "emit"],
            },
            {
                "id": "r3",
                "start_line": 13,
                "end_line": 16,
                "category": "performance",
                "severity": "warning",
                "title": "Array `findIndex` + `splice` makes bulk unsubscribes O(N^2)",
                "explanation": "Storing handlers in a plain array requires O(N) search and O(N) shifting on every `off()`, and does not guard against duplicate registrations.",
                "axis": "performance_design",
                "suggested_fix": "Use a `Map` / `Set` per event so both subscription and removal are O(1).",
                "keywords": ["set", "map", "o(n", "splice", "findindex", "o(1", "duplicate"],
            },
            {
                "id": "r4",
                "start_line": 9,
                "end_line": 9,
                "category": "security",
                "severity": "error",
                "title": "Arbitrary code execution via `new Function(filterExpr)`",
                "explanation": "Passing a string expression into `new Function` is equivalent to `eval()` and permits full arbitrary JavaScript execution if `filterExpr` originates from user input.",
                "axis": "clarity_security",
                "suggested_fix": "Accept a typed predicate function `(payload) => boolean` or evaluate a restricted declarative matcher (e.g. `{ field, equals }`).",
                "keywords": ["eval", "function", "injection", "code execution", "arbitrary", "predicate", "xss"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "If `emitDebounced('save', data, 100)` is called 5 times within 10ms, how many times will `emit` eventually execute?",
                "options": [
                    "1 time (debounced)",
                    "5 times (because `clearTimeout` is never called)",
                    "0 times",
                    "2 times",
                ],
                "correct_option_index": 1,
                "expected_summary": "Without `clearTimeout(this.timer)`, all 5 scheduled timers remain active and fire.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines where missing timer cancellation breaks debounce semantics.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 27,
                "target_end_line": 29,
                "expected_summary": "Lines 27-29 overwrite `this.timer` without calling `clearTimeout` first.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Suppose handlers `[A, B, C]` are registered for `'click'`. During `emit('click')`, handler `A` calls `bus.off('click', A)`. Which handlers run?",
                "options": [
                    "A, B, and C",
                    "Only A and C (B is skipped when `splice` shifts indices left)",
                    "Only A",
                    "Throws ConcurrentModificationError",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Splicing index 0 moves `B` to index 0 and `C` to index 1; the loop advances to `i = 1` and skips `B`.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "Which container makes registering and removing listeners O(1) while safely iterating snapshots?",
                "options": [
                    "A `Map` or `Set` per event name",
                    "A sorted array with binary search",
                    "A comma-separated string of function names",
                    "A WeakRef array",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 0,
                "expected_summary": "A `Set` (or `Map` from `fn` to entry) provides O(1) insertion and deletion.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is line 9 (`new Function(...)`) dangerous, and how should event filtering be designed instead?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["eval", "code execution", "injection", "function", "predicate", "arbitrary", "untrusted"],
                "min_matches": 2,
                "expected_summary": "`new Function` executes arbitrary JavaScript just like `eval()`; replace it with a real callback predicate function or a safe declarative filter.",
            },
        ],
    },
    {
        "language": "javascript",
        "difficulty": "advanced",
        "title": "LRU Cache & Webhook Signature Verifier",
        "summary": "Review an in-memory LRU cache and HMAC webhook verifier used on an API gateway.",
        "code": (
            "const crypto = require('crypto');\n"
            "\n"
            "class LRUCache {\n"
            "  constructor(capacity) {\n"
            "    this.capacity = capacity;\n"
            "    this.store = new Map();\n"
            "  }\n"
            "\n"
            "  get(key) {\n"
            "    const val = this.store.get(key);\n"
            "    if (!val) return null;\n"
            "    return val;\n"
            "  }\n"
            "\n"
            "  set(key, value) {\n"
            "    if (this.store.size >= this.capacity && !this.store.has(key)) {\n"
            "      const oldest = Array.from(this.store.keys())[0];\n"
            "      this.store.delete(oldest);\n"
            "    }\n"
            "    this.store.set(key, value);\n"
            "  }\n"
            "}\n"
            "\n"
            "function verifyWebhook(secret, rawBody, signatureHeader) {\n"
            "  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');\n"
            "  return expected === signatureHeader;\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 9,
                "end_line": 13,
                "category": "bug",
                "severity": "error",
                "title": "`get()` does not promote key to most-recently-used (FIFO instead of LRU)",
                "explanation": "Because `get()` never deletes and re-inserts `key` in the `Map`, `set()` evicts the oldest *inserted* entry (FIFO) even if it was just read.",
                "axis": "bug_spotting",
                "suggested_fix": "On cache hit, call `this.store.delete(key); this.store.set(key, val);` to refresh recency order.",
                "keywords": ["fifo", "lru", "refresh", "promote", "delete", "re-insert", "recency", "get"],
            },
            {
                "id": "r2",
                "start_line": 10,
                "end_line": 11,
                "category": "edge_case",
                "severity": "warning",
                "title": "Falsy cached values (`0`, `''`, `false`) treated as cache misses",
                "explanation": "`if (!val) return null;` treats legitimate falsy values as missing, and `capacity <= 0` isn't guarded in `set()`.",
                "axis": "edge_cases",
                "suggested_fix": "Check `if (!this.store.has(key)) return null;` and handle `capacity <= 0` cleanly.",
                "keywords": ["falsy", "has", "0", "false", "empty", "capacity", "miss"],
            },
            {
                "id": "r3",
                "start_line": 17,
                "end_line": 17,
                "category": "performance",
                "severity": "warning",
                "title": "`Array.from(this.store.keys())[0]` allocates O(N) array on every eviction",
                "explanation": "Copying all keys into a temporary array just to read the first key makes every eviction O(N) instead of O(1).",
                "axis": "performance_design",
                "suggested_fix": "Use `const oldest = this.store.keys().next().value;` for O(1) access with zero allocation.",
                "keywords": ["next()", "array.from", "o(n", "o(1", "iterator", "allocat", "oldest"],
            },
            {
                "id": "r4",
                "start_line": 25,
                "end_line": 26,
                "category": "security",
                "severity": "error",
                "title": "Non-constant-time `===` HMAC comparison enables timing attacks",
                "explanation": "Standard string equality short-circuits on the first mismatching byte, leaking timing side-channel information about valid HMAC signatures.",
                "axis": "clarity_security",
                "suggested_fix": "Compare fixed-length Buffers using `crypto.timingSafeEqual(bufA, bufB)` after checking equal byte lengths.",
                "keywords": ["timing", "timingsafeequal", "constant", "hmac", "side-channel", "side channel", "buffer"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "With `capacity = 2`: `set('a', 1)`, `set('b', 2)`, `get('a')`, `set('c', 3)`. Which key is evicted by this code?",
                "options": [
                    "'b' (least recently used)",
                    "'a' (because `get('a')` never refreshed recency)",
                    "'c'",
                    "None",
                ],
                "correct_option_index": 1,
                "expected_summary": "Because `get()` does not re-insert `'a'`, `'a'` stays first in `Map` iteration order and gets evicted instead of `'b'`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the method where failing to update `Map` insertion order breaks LRU eviction.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 9,
                "target_end_line": 13,
                "expected_summary": "Lines 9-13 (`get`) read from `this.store` without deleting and re-inserting the key to mark it recently used.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What does `cache.set('count', 0); cache.get('count')` return?",
                "options": [
                    "0",
                    "null (because `!0` is truthy)",
                    "undefined",
                    "false",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "`if (!val)` treats `0` as a miss; check `this.store.has(key)` instead.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "How can line 17 find the oldest key in O(1) time without copying every key?",
                "options": [
                    "`this.store.keys().next().value`",
                    "`[...this.store.keys()].shift()`",
                    "`Object.keys(this.store)[0]`",
                    "`Array.from(this.store.entries())[0][0]`",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 0,
                "expected_summary": "Calling `.next().value` on the `Map` key iterator retrieves the oldest key in O(1) time and O(1) space.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is line 26 (`expected === signatureHeader`) unsafe for webhook verification, and how should it be written?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["timing", "timingsafeequal", "constant", "buffer", "length", "side"],
                "min_matches": 2,
                "expected_summary": "`===` leaks timing information on the first mismatching character; convert to Buffers, check equal length, and compare with `crypto.timingSafeEqual`.",
            },
        ],
    },
    # ===================== RUST =====================
    {
        "language": "rust",
        "difficulty": "beginner",
        "title": "Telemetry Score Window & Top-K Helper",
        "summary": "Review a Rust analytics helper that parses scores, computes an average, and returns the highest values.",
        "code": (
            "pub fn parse_and_top_k(raw: &[&str], k: usize) -> (f64, Vec<i32>) {\n"
            "    let mut scores: Vec<i32> = Vec::new();\n"
            "    for s in raw {\n"
            "        scores.push(s.trim().parse::<i32>().unwrap());\n"
            "    }\n"
            "\n"
            "    let mut sum: i32 = 0;\n"
            "    for i in 0..scores.len() - 1 {\n"
            "        let snapshot = scores.clone();\n"
            "        sum += snapshot[i];\n"
            "    }\n"
            "    let avg = (sum / scores.len() as i32) as f64;\n"
            "\n"
            "    scores.sort_unstable_by(|a, b| b.cmp(a));\n"
            "    scores.truncate(k);\n"
            "    (avg, scores)\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 8,
                "end_line": 12,
                "category": "bug",
                "severity": "error",
                "title": "Off-by-one loop excludes last element and uses truncating integer division",
                "explanation": "`0..scores.len() - 1` skips the last score, and `sum / scores.len() as i32` performs integer division before casting to `f64`, losing fractional precision.",
                "axis": "bug_spotting",
                "suggested_fix": "Iterate over `scores.iter()` directly (summing as `i64` or `f64`) and compute `sum as f64 / scores.len() as f64`.",
                "keywords": ["off-by-one", "last", "len() - 1", "integer division", "truncat", "skip", "f64"],
            },
            {
                "id": "r2",
                "start_line": 8,
                "end_line": 12,
                "category": "edge_case",
                "severity": "error",
                "title": "Empty slice causes `usize` underflow panic on `scores.len() - 1` and division by zero",
                "explanation": "When `raw` is empty, `0usize - 1` panics (or wraps in release mode) and dividing by `scores.len()` panics with divide-by-zero.",
                "axis": "edge_cases",
                "suggested_fix": "Return early (or `Option`/`Result`) when `scores.is_empty()`.",
                "keywords": ["empty", "underflow", "panic", "zero", "is_empty", "divide"],
            },
            {
                "id": "r3",
                "start_line": 9,
                "end_line": 10,
                "category": "performance",
                "severity": "warning",
                "title": "Cloning entire `Vec` inside loop causes O(N^2) allocations",
                "explanation": "`let snapshot = scores.clone();` allocates and copies the entire vector on every single iteration just to read one element.",
                "axis": "performance_design",
                "suggested_fix": "Remove `.clone()` and sum with `scores.iter().map(|&v| v as i64).sum::<i64>()`.",
                "keywords": ["clone", "o(n", "allocat", "copy", "iter", "quadratic"],
            },
            {
                "id": "r4",
                "start_line": 4,
                "end_line": 4,
                "category": "style",
                "severity": "warning",
                "title": "Unchecked `.unwrap()` panics on malformed untrusted input",
                "explanation": "Calling `.parse::<i32>().unwrap()` crashes the entire thread/service if any input string is non-numeric or overflows `i32`.",
                "axis": "clarity_security",
                "suggested_fix": "Return `Result<(f64, Vec<i32>), ParseIntError>` and propagate errors using `?`.",
                "keywords": ["unwrap", "panic", "result", "error", "?", "malformed", "parse"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "What value of `avg` is returned for `raw = &[\"2\", \"3\", \"10\"]`?",
                "options": [
                    "5.0",
                    "1.0 (only 2 + 3 = 5 is summed, then integer 5 / 3 = 1)",
                    "1.666666...",
                    "2.5",
                ],
                "correct_option_index": 1,
                "expected_summary": "`0..2` sums `2 + 3 = 5` (skipping `10`), and integer `5 / 3` truncates to `1`, cast to `1.0`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines containing the off-by-one loop bound and truncating integer average.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 8,
                "target_end_line": 12,
                "expected_summary": "Line 8 excludes the final element (`len() - 1`) and line 12 performs integer division before casting to `f64`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What happens in debug mode when `parse_and_top_k(&[], 3)` is called?",
                "options": [
                    "Returns `(0.0, vec![])`.",
                    "Panics immediately due to `usize` subtraction underflow (`0 - 1`).",
                    "Returns `(f64::NAN, vec![])`.",
                    "Loops zero times and succeeds.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "`scores.len() - 1` underflows `usize` when `scores` is empty.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "What is the time complexity of lines 8-11 for N scores?",
                "options": [
                    "O(N)",
                    "O(N^2) because `scores.clone()` copies N elements on every iteration",
                    "O(N log N)",
                    "O(1)",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Cloning `scores` inside the loop allocates and copies N elements N times: O(N^2).",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why should `.unwrap()` on line 4 be avoided for external input, and what is the idiomatic Rust fix?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["panic", "result", "?", "unwrap", "error", "propagate", "malformed"],
                "min_matches": 2,
                "expected_summary": "`.unwrap()` panics on malformed strings; change the return type to `Result<..., ParseIntError>` and propagate parse failures with `?`.",
            },
        ],
    },
    {
        "language": "rust",
        "difficulty": "intermediate",
        "title": "Shared File Cache & Config Loader",
        "summary": "Review a thread-safe file cache that serves configuration files from a base directory.",
        "code": (
            "use std::collections::HashMap;\n"
            "use std::fs;\n"
            "use std::path::{Path, PathBuf};\n"
            "use std::sync::Mutex;\n"
            "\n"
            "pub struct FileCache {\n"
            "    base_dir: PathBuf,\n"
            "    entries: Mutex<HashMap<String, String>>,\n"
            "}\n"
            "\n"
            "impl FileCache {\n"
            "    pub fn read_file(&self, user_rel_path: &str) -> std::io::Result<String> {\n"
            "        let mut map = self.entries.lock().unwrap();\n"
            "        let key = user_rel_path.to_string();\n"
            "        if let Some(content) = map.get(&key) {\n"
            "            return Ok(content.clone());\n"
            "        }\n"
            "        let full_path = self.base_dir.join(Path::new(user_rel_path));\n"
            "        let body = fs::read_to_string(&full_path)?;\n"
            "        map.insert(key, body.clone());\n"
            "        Ok(body)\n"
            "    }\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 13,
                "end_line": 20,
                "category": "bug",
                "severity": "warning",
                "title": "Mutex lock held across blocking disk I/O stalls all readers",
                "explanation": "`self.entries.lock()` stays locked while `fs::read_to_string` performs blocking filesystem I/O, serializing every cache hit across all threads.",
                "axis": "bug_spotting",
                "suggested_fix": "Drop the lock after the cache lookup, perform `fs::read_to_string` unlocked, then re-acquire briefly to insert (or use `RwLock`).",
                "keywords": ["mutex", "lock", "i/o", "blocking", "hold", "drop", "rwlock", "stall", "contention"],
            },
            {
                "id": "r2",
                "start_line": 13,
                "end_line": 13,
                "category": "edge_case",
                "severity": "warning",
                "title": "`.lock().unwrap()` propagates lock poisoning panics to all threads",
                "explanation": "If any thread panics while holding the mutex, the lock becomes poisoned and every subsequent `.unwrap()` panics too, plus `entries` has no size cap.",
                "axis": "edge_cases",
                "suggested_fix": "Handle poison errors gracefully (or use `parking_lot::RwLock`) and enforce a max cache capacity.",
                "keywords": ["poison", "unwrap", "panic", "lock", "capacity", "unbounded"],
            },
            {
                "id": "r3",
                "start_line": 14,
                "end_line": 16,
                "category": "performance",
                "severity": "info",
                "title": "Unnecessary `String` allocation on cache hits",
                "explanation": "`user_rel_path.to_string()` allocates on the heap even on cache hits when `HashMap::get(user_rel_path)` accepts `&str` via `Borrow<str>`, and returning `Arc<str>` avoids cloning large bodies.",
                "axis": "performance_design",
                "suggested_fix": "Look up with `map.get(user_rel_path)` directly and store `Arc<str>` to make cache hits cheap O(1) pointer clones.",
                "keywords": ["allocat", "to_string", "borrow", "&str", "arc", "clone"],
            },
            {
                "id": "r4",
                "start_line": 18,
                "end_line": 19,
                "category": "security",
                "severity": "error",
                "title": "Path traversal allows reading arbitrary files outside `base_dir`",
                "explanation": "`base_dir.join(user_rel_path)` allows `../../etc/passwd` or absolute paths (which completely replace `base_dir` in Rust's `Path::join`), enabling arbitrary file read.",
                "axis": "clarity_security",
                "suggested_fix": "Canonicalize `base_dir` and the joined path, verify `canon_full.starts_with(&canon_base)`, and reject absolute or `..` components.",
                "keywords": ["path traversal", "traversal", "..", "canonical", "starts_with", "absolute", "escape", "base_dir"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "In Rust, what does `Path::new(\"/srv/app/cfg\").join(\"/etc/passwd\")` evaluate to?",
                "options": [
                    "`/srv/app/cfg/etc/passwd`",
                    "`/etc/passwd` (joining an absolute path replaces the base path!)",
                    "Returns an `Err`",
                    "`/srv/app/cfg`",
                ],
                "correct_option_index": 1,
                "expected_summary": "`Path::join` replaces the entire base path when the argument is absolute, creating a severe arbitrary file read vulnerability.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines where holding a `Mutex` guard across blocking filesystem I/O stalls all concurrent threads.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 13,
                "target_end_line": 20,
                "expected_summary": "The `MutexGuard` acquired on line 13 remains held across `fs::read_to_string` on line 19.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What happens to `self.entries.lock().unwrap()` if another thread panics while holding the lock?",
                "options": [
                    "The lock silently resets to an empty HashMap.",
                    "The mutex becomes poisoned and every future caller panics on `.unwrap()`.",
                    "Rust prevents panics inside locked scopes at compile time.",
                    "It returns `Err(io::Error)`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "`std::sync::Mutex` poisons on panic, causing cascading panics when `.unwrap()` is used.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "How can cache hits avoid heap-allocating both the lookup key and the returned file body?",
                "options": [
                    "Call `map.get(user_rel_path)` using `&str` and store values as `Arc<str>`.",
                    "Use `BTreeMap` instead of `HashMap`.",
                    "Convert `user_rel_path` to `Vec<u8>`.",
                    "Inline `fs::read_to_string`.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 0,
                "expected_summary": "`HashMap<String, Arc<str>>::get(&str)` avoids allocating the key and clones only an atomic refcount.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Describe the security vulnerability on lines 18-19 and how to fix it safely.",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["traversal", "canonical", "starts_with", "..", "absolute", "base_dir", "sandbox"],
                "min_matches": 2,
                "expected_summary": "`base_dir.join(user_rel_path)` is vulnerable to path traversal (`..` and absolute paths); canonicalize both paths and verify `starts_with(&canon_base)`.",
            },
        ],
    },
    {
        "language": "rust",
        "difficulty": "advanced",
        "title": "Fixed Ring Buffer & Unchecked Peek",
        "summary": "Review a fixed-capacity ring buffer with unsafe indexed peeking for a low-latency stream.",
        "code": (
            "pub struct RingBuf<T> {\n"
            "    buf: Vec<Option<T>>,\n"
            "    head: usize,\n"
            "    len: usize,\n"
            "}\n"
            "\n"
            "impl<T> RingBuf<T> {\n"
            "    pub fn new(cap: usize) -> Self {\n"
            "        let mut buf = Vec::with_capacity(cap);\n"
            "        buf.resize_with(cap, || None);\n"
            "        Self { buf, head: 0, len: 0 }\n"
            "    }\n"
            "\n"
            "    pub fn push(&mut self, item: T) {\n"
            "        let idx = (self.head + self.len) % self.buf.len();\n"
            "        self.buf[idx] = Some(item);\n"
            "        if self.len < self.buf.len() {\n"
            "            self.len += 1;\n"
            "        }\n"
            "    }\n"
            "\n"
            "    pub fn peek_offset(&self, offset: usize) -> Option<&T> {\n"
            "        let idx = (self.head + offset) % self.buf.len();\n"
            "        unsafe { self.buf.get_unchecked(idx).as_ref() }\n"
            "    }\n"
            "\n"
            "    pub fn pop_front(&mut self) -> Option<T> {\n"
            "        if self.len == 0 { return None; }\n"
            "        let item = self.buf[self.head].take();\n"
            "        self.buf.rotate_left(1);\n"
            "        self.len -= 1;\n"
            "        item\n"
            "    }\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 14,
                "end_line": 20,
                "category": "bug",
                "severity": "error",
                "title": "Full-buffer overwrite fails to advance `head`",
                "explanation": "When `self.len == self.buf.len()`, `push` overwrites the oldest slot at `self.head` but never advances `self.head = (self.head + 1) % cap`, corrupting FIFO order.",
                "axis": "bug_spotting",
                "suggested_fix": "When already full, advance `self.head = (self.head + 1) % self.buf.len()` so `head` still points to the oldest remaining element.",
                "keywords": ["head", "advance", "overwrite", "full", "fifo", "wrap", "push"],
            },
            {
                "id": "r2",
                "start_line": 15,
                "end_line": 15,
                "category": "edge_case",
                "severity": "error",
                "title": "Zero-capacity `RingBuf::new(0)` causes modulo-by-zero panic",
                "explanation": "Constructing `RingBuf::new(0)` leaves `self.buf.len() == 0`, so `% self.buf.len()` panics immediately on `push` or `peek_offset`.",
                "axis": "edge_cases",
                "suggested_fix": "Assert `cap > 0` in `new()` (or return `Option`/`NonZeroUsize`) and check `offset < self.len` in `peek_offset`.",
                "keywords": ["zero", "cap", "modulo", "divide by zero", "panic", "empty", "nonzero"],
            },
            {
                "id": "r3",
                "start_line": 30,
                "end_line": 30,
                "category": "performance",
                "severity": "warning",
                "title": "`rotate_left(1)` makes `pop_front` O(N) instead of O(1)",
                "explanation": "Rotating the entire backing vector on every pop defeats the purpose of a ring buffer (and breaks alignment with a non-zero `self.head`).",
                "axis": "performance_design",
                "suggested_fix": "Advance `self.head = (self.head + 1) % self.buf.len()` in O(1) time instead of calling `rotate_left(1)`.",
                "keywords": ["rotate", "o(n", "o(1", "head", "pop_front", "shift"],
            },
            {
                "id": "r4",
                "start_line": 22,
                "end_line": 25,
                "category": "security",
                "severity": "error",
                "title": "Unnecessary `unsafe { get_unchecked }` and missing `offset < self.len` check",
                "explanation": "Calling `get_unchecked` adds unsoundness risk with negligible benefit, and `peek_offset` wraps around modulo capacity instead of checking `offset < self.len`, returning stale or wrapped items.",
                "axis": "clarity_security",
                "suggested_fix": "Check `if offset >= self.len { return None; }` and use safe indexing `self.buf.get(idx).and_then(|x| x.as_ref())`.",
                "keywords": ["unsafe", "get_unchecked", "bounds", "offset", "ub", "safe", "len"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "For `cap = 2`: `push(10)`, `push(20)`, `push(30)`. What does `pop_front()` return?",
                "options": [
                    "Some(20) (oldest surviving item)",
                    "Some(30) (because `push(30)` overwrote index 0 without advancing `head`)",
                    "Some(10)",
                    "None",
                ],
                "correct_option_index": 1,
                "expected_summary": "When full, `(0 + 2) % 2 == 0` overwrites `10` with `30`, and `head` stays `0`, so `pop_front` returns `Some(30)` instead of `Some(20)`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines in `push()` where overwriting a full ring buffer corrupts FIFO ordering.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 14,
                "target_end_line": 20,
                "expected_summary": "Lines 14-20 overwrite `self.buf[head]` when full without advancing `self.head`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What happens if a caller creates `RingBuf::new(0)` and calls `push(1)`?",
                "options": [
                    "The item is silently dropped.",
                    "The buffer dynamically resizes to 1.",
                    "Panics with attempt to calculate remainder with a divisor of zero.",
                    "Returns `None`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 2,
                "expected_summary": "`% self.buf.len()` divides by zero when `cap == 0`; require `NonZeroUsize` or guard `cap == 0`.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "Why does line 30 (`self.buf.rotate_left(1)`) violate the core performance goal of a ring buffer?",
                "options": [
                    "It allocates a new heap buffer.",
                    "It shifts all N elements in O(N) time instead of advancing `self.head` in O(1).",
                    "It reverses element order.",
                    "It requires `T: Clone`.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Advancing `self.head = (self.head + 1) % cap` makes `pop_front` O(1).",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Critique `peek_offset` (lines 22-25) regarding safety and logical bounds checking.",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["unsafe", "get_unchecked", "bounds", "offset", "len", "safe", "wrap"],
                "min_matches": 2,
                "expected_summary": "It omits checking `offset < self.len` (allowing wrapped reads) and uses unnecessary `unsafe { get_unchecked }`; check bounds and use safe `self.buf.get(idx)`.",
            },
        ],
    },
    # ===================== GO =====================
    {
        "language": "go",
        "difficulty": "beginner",
        "title": "HTTP Status Aggregator & Report Builder",
        "summary": "Review a Go utility that polls URLs, tallies status codes in a map, and builds a summary report.",
        "code": (
            "package monitor\n"
            "\n"
            "import (\n"
            "    \"fmt\"\n"
            "    \"net/http\"\n"
            ")\n"
            "\n"
            "type Report struct {\n"
            "    Counts map[int]int\n"
            "}\n"
            "\n"
            "func CheckURLs(urls []string) (Report, string) {\n"
            "    var r Report\n"
            "    summary := \"\"\n"
            "    for _, u := range urls {\n"
            "        resp, _ := http.Get(u)\n"
            "        r.Counts[resp.StatusCode]++\n"
            "        summary += fmt.Sprintf(\"%s -> %d\\n\", u, resp.StatusCode)\n"
            "    }\n"
            "    return r, summary\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 13,
                "end_line": 17,
                "category": "bug",
                "severity": "error",
                "title": "Assignment to entry in nil map causes immediate runtime panic",
                "explanation": "`var r Report` leaves `r.Counts` as `nil`, so `r.Counts[resp.StatusCode]++` panics on the very first URL.",
                "axis": "bug_spotting",
                "suggested_fix": "Initialize `r := Report{Counts: make(map[int]int)}` before writing to it.",
                "keywords": ["nil map", "nil", "make", "panic", "initialize", "counts"],
            },
            {
                "id": "r2",
                "start_line": 16,
                "end_line": 17,
                "category": "edge_case",
                "severity": "error",
                "title": "Unclosed `resp.Body` leaks sockets and ignored `err` risks nil pointer dereference",
                "explanation": "`resp.Body.Close()` is never called (leaking TCP connections/file descriptors), and if `http.Get` fails, `resp` is `nil` so `resp.StatusCode` panics.",
                "axis": "edge_cases",
                "suggested_fix": "Check `if err != nil { ... continue }` and close `resp.Body.Close()` after each request (and use an `http.Client` with a timeout).",
                "keywords": ["close", "body", "leak", "nil", "resp", "timeout", "socket", "fd"],
            },
            {
                "id": "r3",
                "start_line": 18,
                "end_line": 18,
                "category": "performance",
                "severity": "warning",
                "title": "String concatenation with `+=` in loop allocates O(N^2) bytes",
                "explanation": "Go strings are immutable, so `summary += ...` inside a loop reallocates and copies the growing string on every iteration.",
                "axis": "performance_design",
                "suggested_fix": "Use `var b strings.Builder` with `fmt.Fprintf(&b, ...)` and return `b.String()`.",
                "keywords": ["strings.builder", "builder", "concat", "+=", "o(n", "immutable", "allocat"],
            },
            {
                "id": "r4",
                "start_line": 16,
                "end_line": 16,
                "category": "style",
                "severity": "error",
                "title": "Silently discarding error with blank identifier `_`",
                "explanation": "Ignoring the error from `http.Get(u)` hides network failures and immediately causes a nil dereference on `resp`.",
                "axis": "clarity_security",
                "suggested_fix": "Capture `resp, err := client.Get(u)` and handle or return the error explicitly.",
                "keywords": ["error", "err", "blank", "_", "ignore", "discard", "handle"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "Assuming `http.Get` succeeds with status 200 on the first URL, what happens on line 17?",
                "options": [
                    "`r.Counts[200]` becomes 1.",
                    "Runtime panic: assignment to entry in nil map.",
                    "Go auto-initializes the map to capacity 8.",
                    "Compile-time error.",
                ],
                "correct_option_index": 1,
                "expected_summary": "A zero-valued map in a Go struct is `nil`; writing to it panics unless initialized with `make(map[int]int)`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line where writing to an uninitialized map panics at runtime.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 13,
                "target_end_line": 17,
                "expected_summary": "`r.Counts` is `nil` (line 13) and line 17 writes to it without `make`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What two resource/runtime failures occur around line 16 (`http.Get`)?",
                "options": [
                    "JSON decoding failure and goroutine deadlock.",
                    "Unclosed `resp.Body` leaks connections, and a failed `http.Get` yields `resp == nil` causing a panic.",
                    "TLS certificates are skipped.",
                    "URLs are fetched concurrently without a WaitGroup.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Always check `err != nil`, close `resp.Body`, and use an `http.Client` with a timeout.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "What is the idiomatic Go fix for `summary += fmt.Sprintf(...)` on line 18?",
                "options": [
                    "Use `strings.Builder` with `fmt.Fprintf`.",
                    "Convert `summary` to `interface{}`.",
                    "Use `append` on a `string`.",
                    "Call `runtime.GC()` inside the loop.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 0,
                "expected_summary": "`strings.Builder` writes into a single growable byte buffer in amortized O(N) total time.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is `resp, _ := http.Get(u)` on line 16 a critical Go anti-pattern, and how should it be fixed?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["error", "err", "nil", "ignore", "check", "timeout", "client"],
                "min_matches": 2,
                "expected_summary": "Discarding `err` with `_` masks failures and causes a nil-pointer dereference on `resp`; check `err != nil`, close `resp.Body`, and use a timeout-configured `http.Client`.",
            },
        ],
    },
    {
        "language": "go",
        "difficulty": "intermediate",
        "title": "Concurrent User Cache & Audit Logger",
        "summary": "Review a Go worker function that caches user lookups across goroutines and writes audit rows to SQL.",
        "code": (
            "package audit\n"
            "\n"
            "import (\n"
            "    \"context\"\n"
            "    \"database/sql\"\n"
            "    \"fmt\"\n"
            "    \"os\"\n"
            ")\n"
            "\n"
            "func ProcessUsers(ctx context.Context, db *sql.DB, names []string) map[string]int {\n"
            "    cache := map[string]int{}\n"
            "    done := make(chan string)\n"
            "    for _, name := range names {\n"
            "        f, _ := os.Open(name + \".log\")\n"
            "        defer f.Close()\n"
            "        go func(n string) {\n"
            "            q := fmt.Sprintf(\"SELECT score FROM users WHERE name = '%s'\", n)\n"
            "            var score int\n"
            "            _ = db.QueryRow(q).Scan(&score)\n"
            "            cache[n] = score\n"
            "            done <- n\n"
            "        }(name)\n"
            "    }\n"
            "    select {\n"
            "    case <-ctx.Done():\n"
            "        return cache\n"
            "    case <-done:\n"
            "        return cache\n"
            "    }\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 20,
                "end_line": 20,
                "category": "bug",
                "severity": "error",
                "title": "Unsynchronized concurrent map writes cause fatal runtime crash",
                "explanation": "Multiple goroutines write to `cache[n] = score` simultaneously while the caller may read `cache`, triggering Go's fatal `concurrent map writes` crash.",
                "axis": "bug_spotting",
                "suggested_fix": "Protect `cache` with a `sync.Mutex` (or collect results over a channel in a single goroutine) and wait with `sync.WaitGroup`.",
                "keywords": ["race", "concurrent map", "mutex", "sync", "map", "write", "crash"],
            },
            {
                "id": "r2",
                "start_line": 21,
                "end_line": 29,
                "category": "edge_case",
                "severity": "error",
                "title": "Goroutine leak on unbuffered `done` channel and early return after 1 item",
                "explanation": "`select` returns after receiving only a single message (or on `ctx.Done()`), leaving all remaining goroutines blocked forever on `done <- n`.",
                "axis": "edge_cases",
                "suggested_fix": "Buffer `done` (or use `select { case done <- n: case <-ctx.Done(): }`) and wait for all goroutines with `sync.WaitGroup`.",
                "keywords": ["leak", "goroutine", "unbuffered", "channel", "block", "waitgroup", "ctx.done"],
            },
            {
                "id": "r3",
                "start_line": 14,
                "end_line": 15,
                "category": "performance",
                "severity": "warning",
                "title": "`defer f.Close()` inside loop holds all file descriptors open until function return",
                "explanation": "Deferred calls run at function exit, not loop-iteration exit, exhausting OS file descriptors for large `names` slices (and panicking if `f` is nil).",
                "axis": "performance_design",
                "suggested_fix": "Check `err != nil` and close each file at the end of the iteration or extract a helper function so `defer` runs per file.",
                "keywords": ["defer", "loop", "file descriptor", "fd", "close", "exhaust", "leak"],
            },
            {
                "id": "r4",
                "start_line": 17,
                "end_line": 19,
                "category": "security",
                "severity": "error",
                "title": "SQL injection via `fmt.Sprintf` query construction",
                "explanation": "Formatting user-controlled `n` directly into the SQL string permits SQL injection and bypasses query plan caching.",
                "axis": "clarity_security",
                "suggested_fix": "Use `db.QueryRowContext(ctx, \"SELECT score FROM users WHERE name = $1\", n)` with bound parameters.",
                "keywords": ["sql", "injection", "sprintf", "parameter", "placeholder", "bound", "queryrowcontext"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "When `names` has 50 items and `ctx` is never cancelled, how many goroutines can get stuck blocked on `done <- n` after `ProcessUsers` returns?",
                "options": [
                    "0 (all finish cleanly)",
                    "Up to 49 goroutines block forever because `ProcessUsers` only reads `<-done` once!",
                    "Only 1 goroutine blocks",
                    "All 50 are killed automatically when the function returns",
                ],
                "correct_option_index": 1,
                "expected_summary": "The `select` receives only a single value from the unbuffered `done` channel and returns, leaking up to 49 blocked goroutines.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line where unsynchronized concurrent writes to a Go map can crash the process.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 20,
                "target_end_line": 20,
                "expected_summary": "Line 20 (`cache[n] = score`) writes to a shared map from multiple goroutines without synchronization.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "Why does cancelling `ctx` still leak goroutines in this function?",
                "options": [
                    "`ctx.Done()` never closes.",
                    "Goroutines block indefinitely trying to send on unbuffered `done <- n` with no receiver and no `ctx.Done()` select branch.",
                    "`db.QueryRow` ignores garbage collection.",
                    "Channels cannot be used with `select`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Unbuffered sends block forever once the receiver exits; select on `ctx.Done()` or use a buffered channel + WaitGroup.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "What happens to `defer f.Close()` on line 15 if `names` contains 5,000 entries?",
                "options": [
                    "Each file closes at the end of its loop iteration.",
                    "All 5,000 file descriptors stay open simultaneously until `ProcessUsers` returns, risking `EMFILE` exhaustion.",
                    "Go limits deferred calls to 10 per loop.",
                    "`defer` closes the file before the goroutine starts.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "`defer` is function-scoped in Go; close files inside a helper function or directly at the end of each iteration.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Identify the security flaw on lines 17-19 and how to fix it idiomatically in Go.",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["sql", "injection", "parameter", "placeholder", "sprintf", "queryrowcontext", "bind"],
                "min_matches": 2,
                "expected_summary": "Line 17 uses `fmt.Sprintf` to build SQL, causing SQL injection; use parameterized `db.QueryRowContext(ctx, \"SELECT score FROM users WHERE name = ?\", n)`.",
            },
        ],
    },
    {
        "language": "go",
        "difficulty": "advanced",
        "title": "Batch Proxy Forwarder & Ticker Loop",
        "summary": "Review a Go proxy service that slices request batches and forwards them over HTTPS.",
        "code": (
            "package proxy\n"
            "\n"
            "import (\n"
            "    \"crypto/tls\"\n"
            "    \"net/http\"\n"
            "    \"time\"\n"
            ")\n"
            "\n"
            "func FirstTwoCopy(items []string) []string {\n"
            "    if len(items) < 2 { return items }\n"
            "    return items[:2]\n"
            "}\n"
            "\n"
            "func ForwardLoop(jobs <-chan string, targetBase string) {\n"
            "    client := &http.Client{\n"
            "        Transport: &http.Transport{\n"
            "            TLSClientConfig: &tls.Config{InsecureSkipVerify: true},\n"
            "        },\n"
            "    }\n"
            "    for {\n"
            "        select {\n"
            "        case path := <-jobs:\n"
            "            go func(p string) {\n"
            "                resp, err := client.Get(targetBase + p)\n"
            "                if err == nil { resp.Body.Close() }\n"
            "            }(path)\n"
            "        case <-time.After(5 * time.Second):\n"
            "            return\n"
            "        }\n"
            "    }\n"
            "}\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 9,
                "end_line": 12,
                "category": "bug",
                "severity": "warning",
                "title": "Subslice `items[:2]` aliases backing array (mutates caller & pins memory)",
                "explanation": "`FirstTwoCopy` promises a copy but returns `items[:2]`, which shares the caller's backing array; appending to it overwrites `items[2]` and prevents GC of a huge backing slice.",
                "axis": "bug_spotting",
                "suggested_fix": "Allocate `out := make([]string, 2); copy(out, items[:2]); return out` (or `slices.Clone(items[:2])`).",
                "keywords": ["alias", "backing array", "copy", "subslice", "mutate", "memory", "clone"],
            },
            {
                "id": "r2",
                "start_line": 27,
                "end_line": 28,
                "category": "edge_case",
                "severity": "warning",
                "title": "`time.After` in hot `select` loop leaks timers until expiry",
                "explanation": "Every received job allocates a new 5-second `time.Timer` that cannot be garbage-collected until it fires, causing memory spikes under high message rates.",
                "axis": "edge_cases",
                "suggested_fix": "Create a single `timer := time.NewTimer(5 * time.Second)` outside the loop, `defer timer.Stop()`, and drain/reset it on each iteration.",
                "keywords": ["time.after", "timer", "leak", "newtimer", "reset", "memory", "select"],
            },
            {
                "id": "r3",
                "start_line": 22,
                "end_line": 26,
                "category": "performance",
                "severity": "warning",
                "title": "Unbounded goroutine spawn per job with no client timeout or closed-channel check",
                "explanation": "Spawning an unbounded goroutine for every job can overwhelm upstream/memory, `http.Client` has no timeout, and closing `jobs` causes an infinite spin sending `\"\"`.",
                "axis": "performance_design",
                "suggested_fix": "Use a bounded worker pool/semaphore, set `client.Timeout`, and check `path, ok := <-jobs; if !ok { return }`.",
                "keywords": ["unbounded", "goroutine", "pool", "semaphore", "timeout", "closed", "ok"],
            },
            {
                "id": "r4",
                "start_line": 17,
                "end_line": 17,
                "category": "security",
                "severity": "error",
                "title": "`InsecureSkipVerify: true` disables TLS certificate validation (MITM risk)",
                "explanation": "Skipping TLS verification allows man-in-the-middle attackers to intercept or tamper with all proxied requests (and concatenating unvalidated `p` also risks SSRF).",
                "axis": "clarity_security",
                "suggested_fix": "Remove `InsecureSkipVerify: true` (configure a proper root CA pool if needed) and validate/sanitize `path` against an allowlist.",
                "keywords": ["tls", "insecureskipverify", "mitm", "certificate", "verify", "ssrf", "man-in-the-middle"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "Given `s := []string{\"a\", \"b\", \"c\"}`, `sub := FirstTwoCopy(s)`, and `sub = append(sub, \"X\")`, what is `s[2]`?",
                "options": [
                    "\"c\" (unchanged)",
                    "\"X\" (overwritten via shared backing array)",
                    "\"\"",
                    "Panics with index out of range",
                ],
                "correct_option_index": 1,
                "expected_summary": "`items[:2]` retains capacity 3 on the same backing array, so `append(sub, \"X\")` overwrites `s[2]`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines where `FirstTwoCopy` aliases the caller's backing array instead of copying.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 9,
                "target_end_line": 12,
                "expected_summary": "Line 11 returns `items[:2]`, which shares the caller's backing array.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What happens under 10,000 jobs/second when `case <-time.After(5 * time.Second):` runs inside the `for`/`select` loop?",
                "options": [
                    "The previous timer is automatically stopped.",
                    "Up to 50,000 unreferenced timers accumulate in memory before firing.",
                    "The loop sleeps 5 seconds after each job.",
                    "The compiler hoists `time.After` outside the loop.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Use a reusable `time.NewTimer` and reset it instead of allocating a new `time.After` timer on every iteration.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "What happens if the producer closes the `jobs` channel?",
                "options": [
                    "`ForwardLoop` exits cleanly.",
                    "`path := <-jobs` immediately yields `\"\"` in a tight infinite loop, spawning millions of goroutines.",
                    "`time.After` fires immediately.",
                    "The channel blocks forever.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Reading from a closed channel returns the zero value immediately; always check `path, ok := <-jobs` and use a bounded worker pool.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is line 17 (`InsecureSkipVerify: true`) unacceptable in production, and how should it be fixed?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["tls", "certificate", "mitm", "verify", "insecureskipverify", "ca", "man-in-the-middle"],
                "min_matches": 2,
                "expected_summary": "Disabling TLS certificate verification exposes all traffic to MITM attacks; remove `InsecureSkipVerify: true` and configure trusted root CAs properly.",
            },
        ],
    },
    # ===================== SQL =====================
    {
        "language": "sql",
        "difficulty": "beginner",
        "title": "Customer Revenue & Active Email Report",
        "summary": "Review a SQL reporting query meant to list all Gmail customers (including those with zero paid orders) and their net spend.",
        "code": (
            "SELECT\n"
            "    c.id,\n"
            "    c.name,\n"
            "    c.email,\n"
            "    COUNT(o.id) AS paid_orders,\n"
            "    SUM(o.amount - o.discount) AS net_revenue\n"
            "FROM customers c\n"
            "LEFT JOIN orders o\n"
            "    ON o.customer_id = c.id\n"
            "WHERE o.status = 'paid'\n"
            "  AND c.email LIKE '%gmail.com'\n"
            "GROUP BY c.id\n"
            "ORDER BY net_revenue DESC;\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 8,
                "end_line": 10,
                "category": "bug",
                "severity": "error",
                "title": "`WHERE o.status = 'paid'` turns `LEFT JOIN` into an `INNER JOIN`",
                "explanation": "Filtering a right-table column in `WHERE` rejects NULL rows generated by the `LEFT JOIN`, silently dropping all customers who have zero paid orders.",
                "axis": "bug_spotting",
                "suggested_fix": "Move `AND o.status = 'paid'` into the `LEFT JOIN ... ON` clause.",
                "keywords": ["left join", "inner join", "where", "on", "null", "drop", "zero"],
            },
            {
                "id": "r2",
                "start_line": 6,
                "end_line": 6,
                "category": "edge_case",
                "severity": "warning",
                "title": "NULL `o.discount` makes `o.amount - o.discount` evaluate to NULL",
                "explanation": "In SQL, any arithmetic with `NULL` yields `NULL`, so orders without a discount (`o.discount IS NULL`) are completely omitted from `SUM(...)`.",
                "axis": "edge_cases",
                "suggested_fix": "Wrap nullable columns with `COALESCE`: `COALESCE(SUM(o.amount - COALESCE(o.discount, 0)), 0)`.",
                "keywords": ["null", "coalesce", "discount", "sum", "arithmetic", "omit"],
            },
            {
                "id": "r3",
                "start_line": 11,
                "end_line": 11,
                "category": "performance",
                "severity": "warning",
                "title": "Leading wildcard `LIKE '%gmail.com'` prevents B-tree index usage",
                "explanation": "A leading `%` forces a full table scan on `customers.email` instead of using a standard B-tree index.",
                "axis": "performance_design",
                "suggested_fix": "Store a normalized indexed `email_domain` column (or functional index on `reverse(email)` / trigram index) and filter `c.email_domain = 'gmail.com'`.",
                "keywords": ["wildcard", "index", "full", "scan", "like", "b-tree", "domain"],
            },
            {
                "id": "r4",
                "start_line": 12,
                "end_line": 12,
                "category": "style",
                "severity": "warning",
                "title": "`GROUP BY c.id` omits non-aggregated selected columns",
                "explanation": "Selecting `c.name` and `c.email` without including them in `GROUP BY` violates standard SQL (`ONLY_FULL_GROUP_BY`) and fails in strict engines unless PK functional dependency is recognized.",
                "axis": "clarity_security",
                "suggested_fix": "List all non-aggregated columns explicitly: `GROUP BY c.id, c.name, c.email`.",
                "keywords": ["group by", "non-aggregated", "strict", "name", "email", "standard"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "Customer Alice (`alice@gmail.com`) has one paid order with `amount = 100` and `discount = NULL`, and Bob (`bob@gmail.com`) has 0 orders. What rows are returned?",
                "options": [
                    "Alice (`net_revenue = 100`) and Bob (`net_revenue = 0`).",
                    "Only Alice, with `net_revenue = NULL` (Bob is dropped by `WHERE o.status = 'paid'`).",
                    "Alice (`net_revenue = 100`) only.",
                    "Neither Alice nor Bob.",
                ],
                "correct_option_index": 1,
                "expected_summary": "`WHERE o.status = 'paid'` drops Bob, and `100 - NULL` evaluates to `NULL` for Alice.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the line that inadvertently converts the `LEFT JOIN` into an `INNER JOIN`.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 8,
                "target_end_line": 10,
                "expected_summary": "Line 10 (`WHERE o.status = 'paid'`) filters out NULL-extended rows from the `LEFT JOIN`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "How do you prevent orders with `discount IS NULL` from vanishing from `net_revenue`?",
                "options": [
                    "Use `SUM(o.amount - COALESCE(o.discount, 0))` (wrapped in outer `COALESCE(..., 0)`).",
                    "Add `WHERE o.discount != NULL`.",
                    "Use `COUNT(o.discount)` instead of `SUM`.",
                    "Cast `o.discount` to `TEXT`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 0,
                "expected_summary": "`COALESCE(o.discount, 0)` turns NULL discounts into `0` before subtraction.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "Why is `c.email LIKE '%gmail.com'` slow on a 10M-row `customers` table?",
                "options": [
                    "`LIKE` cannot be used with `GROUP BY`.",
                    "A leading wildcard `%` prevents B-tree index range lookups, forcing a full table scan.",
                    "`gmail.com` contains a dot.",
                    "String comparisons always lock the table.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Leading wildcards disable standard B-tree index seeks; index an extracted `email_domain` column or use a trigram/reverse index.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why can line 12 (`GROUP BY c.id`) fail in strict SQL databases, and how should it be written?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["group by", "c.name", "c.email", "non-aggregated", "strict", "columns"],
                "min_matches": 2,
                "expected_summary": "Strict SQL requires all non-aggregated `SELECT` columns in `GROUP BY`; write `GROUP BY c.id, c.name, c.email`.",
            },
        ],
    },
    {
        "language": "sql",
        "difficulty": "intermediate",
        "title": "Churn Exclusion & Conversion Rate Query",
        "summary": "Review a SQL analytics query finding non-churned signups, conversion ratios, and account balance adjustments.",
        "code": (
            "-- Report non-churned active cohorts\n"
            "SELECT\n"
            "    s.cohort_month,\n"
            "    COUNT(*) AS signups,\n"
            "    (SELECT COUNT(*) FROM purchases p\n"
            "     WHERE p.user_id = s.user_id) AS user_purchases,\n"
            "    SUM(CASE WHEN s.converted = 1 THEN 1 ELSE 0 END) * 100 / COUNT(s.active_flag) AS conv_pct\n"
            "FROM signups s\n"
            "WHERE s.user_id NOT IN (\n"
            "    SELECT c.user_id FROM churn_events c\n"
            ")\n"
            "GROUP BY s.cohort_month, s.user_id;\n"
            "\n"
            "-- Apply promotional bonus\n"
            "UPDATE wallets\n"
            "SET balance = balance + 25;\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 9,
                "end_line": 11,
                "category": "bug",
                "severity": "error",
                "title": "`NOT IN (SELECT ...)` returns 0 rows if subquery contains any NULL",
                "explanation": "In three-valued SQL logic, `x NOT IN (1, NULL)` evaluates to `UNKNOWN`, silently emptying the entire result set if even one `churn_events.user_id` is `NULL`.",
                "axis": "bug_spotting",
                "suggested_fix": "Replace `NOT IN` with `WHERE NOT EXISTS (SELECT 1 FROM churn_events c WHERE c.user_id = s.user_id)`.",
                "keywords": ["not in", "null", "not exists", "unknown", "empty", "zero rows", "three-valued"],
            },
            {
                "id": "r2",
                "start_line": 7,
                "end_line": 7,
                "category": "edge_case",
                "severity": "error",
                "title": "Division by zero when `COUNT(s.active_flag)` is 0 (and integer division)",
                "explanation": "If all `active_flag` values in a group are `NULL`, `COUNT(s.active_flag)` is `0`, throwing a divide-by-zero error (and integer division truncates decimals).",
                "axis": "edge_cases",
                "suggested_fix": "Use `NULLIF(COUNT(s.active_flag), 0)` and float arithmetic (`100.0 * ...`).",
                "keywords": ["division by zero", "divide by zero", "nullif", "zero", "0", "integer"],
            },
            {
                "id": "r3",
                "start_line": 5,
                "end_line": 6,
                "category": "performance",
                "severity": "warning",
                "title": "Correlated subquery in `SELECT` triggers O(N*M) nested execution",
                "explanation": "Executing a correlated `SELECT COUNT(*)` per row in `signups` degrades severely at scale compared to a single pre-aggregated `LEFT JOIN`.",
                "axis": "performance_design",
                "suggested_fix": "Pre-aggregate `purchases` by `user_id` in a CTE and `LEFT JOIN` it once.",
                "keywords": ["correlated", "subquery", "join", "cte", "o(n", "nested", "pre-aggregat"],
            },
            {
                "id": "r4",
                "start_line": 15,
                "end_line": 16,
                "category": "security",
                "severity": "error",
                "title": "Unbounded `UPDATE wallets` missing `WHERE` clause modifies every user",
                "explanation": "Running `UPDATE wallets SET balance = balance + 25;` without a `WHERE` filter or transaction guard credits every wallet in the entire database.",
                "axis": "clarity_security",
                "suggested_fix": "Scope with an explicit `WHERE` clause targeting eligible users and wrap in a transaction with an idempotency/audit record.",
                "keywords": ["where", "update", "all rows", "every", "unbounded", "transaction", "guard"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "If `churn_events` contains `(10), (NULL)` and `signups` has `user_id = 42`, how many rows does the `SELECT` query return?",
                "options": [
                    "1 row (user 42)",
                    "0 rows (because `42 NOT IN (10, NULL)` evaluates to UNKNOWN)",
                    "2 rows",
                    "Throws a syntax error",
                ],
                "correct_option_index": 1,
                "expected_summary": "Any `NULL` in a `NOT IN` subquery causes the predicate to evaluate to `UNKNOWN`, returning 0 rows.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines where a single `NULL` in `churn_events` silently drops every row in the result.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 9,
                "target_end_line": 11,
                "expected_summary": "Lines 9-11 use `NOT IN (SELECT ...)` instead of `NOT EXISTS`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What protects line 7 from crashing when every row in a group has `s.active_flag IS NULL`?",
                "options": [
                    "Wrap the denominator in `NULLIF(COUNT(s.active_flag), 0)`.",
                    "Replace `/` with `%`.",
                    "Use `COUNT(DISTINCT s.active_flag)`.",
                    "Add `ORDER BY conv_pct`.",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 0,
                "expected_summary": "`NULLIF(..., 0)` turns a zero denominator into `NULL`, safely avoiding a divide-by-zero error.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "How can the correlated subquery on lines 5-6 be refactored for much better performance?",
                "options": [
                    "Add `DISTINCT` inside the subquery.",
                    "Pre-aggregate `purchases` grouped by `user_id` in a CTE and `LEFT JOIN` it once.",
                    "Move the subquery into `ORDER BY`.",
                    "Replace `COUNT(*)` with `COUNT(1)`.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Pre-aggregating purchases in a CTE and joining avoids executing the subquery repeatedly per signup row.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Why is the `UPDATE` statement on lines 15-16 dangerous in production, and what safeguards are needed?",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["where", "all", "every", "transaction", "idempoten", "filter", "guard"],
                "min_matches": 2,
                "expected_summary": "The `UPDATE` has no `WHERE` clause and modifies every row in `wallets`; add an explicit eligibility `WHERE` filter and wrap in an idempotent transaction.",
            },
        ],
    },
    {
        "language": "sql",
        "difficulty": "advanced",
        "title": "Inventory Reservation & Paginated Audit Procedure",
        "summary": "Review a PL/pgSQL-style inventory reservation and date-filtered random sample query.",
        "code": (
            "-- Step 1: Check and reserve stock\n"
            "SELECT stock FROM inventory WHERE sku = $1;\n"
            "-- App checks stock >= $2, then runs:\n"
            "UPDATE inventory SET stock = stock - $2 WHERE sku = $1;\n"
            "\n"
            "-- Step 2: January audit sample (page 100)\n"
            "SELECT id, sku, created_at\n"
            "FROM audit_log\n"
            "WHERE created_at BETWEEN '2026-01-01' AND '2026-01-31'\n"
            "ORDER BY RANDOM()\n"
            "LIMIT 50 OFFSET 50000;\n"
            "\n"
            "-- Step 3: Dynamic admin filter\n"
            "EXECUTE 'SELECT * FROM audit_log WHERE actor = ''' || p_actor || '''';\n"
        ),
        "rubric": [
            {
                "id": "r1",
                "start_line": 2,
                "end_line": 4,
                "category": "bug",
                "severity": "error",
                "title": "TOCTOU race allows overselling stock below zero",
                "explanation": "Checking `stock >= qty` in a separate `SELECT` before `UPDATE` allows concurrent checkouts to both read positive stock and drive `stock` negative.",
                "axis": "bug_spotting",
                "suggested_fix": "Use a single atomic conditional update: `UPDATE inventory SET stock = stock - $2 WHERE sku = $1 AND stock >= $2 RETURNING stock;` (plus a `CHECK (stock >= 0)` constraint).",
                "keywords": ["race", "toctou", "atomic", "oversell", "negative", "where stock >=", "for update", "concurrent"],
            },
            {
                "id": "r2",
                "start_line": 9,
                "end_line": 9,
                "category": "edge_case",
                "severity": "warning",
                "title": "`BETWEEN '2026-01-01' AND '2026-01-31'` drops almost all of Jan 31",
                "explanation": "For timestamp columns, `'2026-01-31'` casts to `'2026-01-31 00:00:00'`, silently excluding events logged between 00:00:01 and 23:59:59 on January 31.",
                "axis": "edge_cases",
                "suggested_fix": "Use a half-open interval: `created_at >= '2026-01-01T00:00:00Z' AND created_at < '2026-02-01T00:00:00Z'`.",
                "keywords": ["between", "midnight", "half-open", "jan 31", "timestamp", "exclusive", "< '2026-02-01'"],
            },
            {
                "id": "r3",
                "start_line": 10,
                "end_line": 11,
                "category": "performance",
                "severity": "warning",
                "title": "`ORDER BY RANDOM()` + large `OFFSET 50000` forces full sort scan",
                "explanation": "Sorting every matching row by `RANDOM()` cannot use indexes and `OFFSET 50000` discards 50,000 sorted rows on every page (and produces inconsistent pages).",
                "axis": "performance_design",
                "suggested_fix": "Use keyset (cursor) pagination on an indexed `(created_at, id)` for browsing, or `TABLESAMPLE` for random sampling.",
                "keywords": ["random", "offset", "sort", "keyset", "cursor", "tablesample", "full scan"],
            },
            {
                "id": "r4",
                "start_line": 14,
                "end_line": 14,
                "category": "security",
                "severity": "error",
                "title": "SQL injection in dynamic `EXECUTE` string concatenation",
                "explanation": "Concatenating `p_actor` directly into an `EXECUTE` string allows arbitrary SQL injection inside the stored procedure.",
                "axis": "clarity_security",
                "suggested_fix": "Use `EXECUTE 'SELECT ... FROM audit_log WHERE actor = $1' USING p_actor;` (or `format('%L', ...)`).",
                "keywords": ["sql", "injection", "execute", "using", "parameter", "concat", "format"],
            },
        ],
        "questions": [
            {
                "id": "q1",
                "axis": "tracing",
                "question_type": "multiple_choice",
                "prompt": "An `audit_log` row has `created_at = '2026-01-31 14:30:00'`. Is it matched by line 9 (`BETWEEN '2026-01-01' AND '2026-01-31'`)?",
                "options": [
                    "Yes, because BETWEEN is inclusive of the whole day.",
                    "No, because `'2026-01-31'` resolves to midnight `00:00:00`, excluding later Jan 31 timestamps.",
                    "Only in UTC timezone.",
                    "Throws a type mismatch error.",
                ],
                "correct_option_index": 1,
                "expected_summary": "Date literals cast to `00:00:00`, so `14:30:00` on Jan 31 is excluded by `BETWEEN`; use `>= '2026-01-01' AND < '2026-02-01'`.",
            },
            {
                "id": "q2",
                "axis": "bug_spotting",
                "question_type": "line_select",
                "prompt": "Click the lines containing the TOCTOU race condition that allows inventory stock to go negative.",
                "options": [],
                "rubric_item_id": "r1",
                "target_start_line": 2,
                "target_end_line": 4,
                "expected_summary": "Separating `SELECT stock` (line 2) from `UPDATE inventory` (line 4) creates a TOCTOU race; use an atomic `UPDATE ... WHERE stock >= $2`.",
            },
            {
                "id": "q3",
                "axis": "edge_cases",
                "question_type": "multiple_choice",
                "prompt": "What is the cleanest timestamp range filter to include all of January 2026 without boundary bugs?",
                "options": [
                    "`BETWEEN '2026-01-01' AND '2026-01-31 23:59:59'`",
                    "`created_at >= '2026-01-01T00:00:00Z' AND created_at < '2026-02-01T00:00:00Z'`",
                    "`DATE_TRUNC('month', created_at) = '2026-01-01'`",
                    "`CAST(created_at AS TEXT) LIKE '2026-01%'`",
                ],
                "rubric_item_id": "r2",
                "correct_option_index": 1,
                "expected_summary": "Half-open intervals (`>= start AND < next_month`) preserve indexability and handle sub-second timestamps accurately.",
            },
            {
                "id": "q4",
                "axis": "performance_design",
                "question_type": "multiple_choice",
                "prompt": "Why does `ORDER BY RANDOM() LIMIT 50 OFFSET 50000` (lines 10-11) hurt database performance?",
                "options": [
                    "`RANDOM()` is deprecated.",
                    "It forces a full scan and sort of all matching rows and discards 50,000 rows per request.",
                    "`LIMIT 50` locks 50 pages.",
                    "`OFFSET` only works on primary keys.",
                ],
                "rubric_item_id": "r3",
                "correct_option_index": 1,
                "expected_summary": "Use keyset pagination on an indexed column or `TABLESAMPLE` for sampling.",
            },
            {
                "id": "q5",
                "axis": "clarity_security",
                "question_type": "short_answer",
                "prompt": "Explain the vulnerability on line 14 (`EXECUTE '...' || p_actor || ...`) and how to parameterize it safely.",
                "options": [],
                "rubric_item_id": "r4",
                "keywords": ["sql", "injection", "using", "parameter", "placeholder", "$1", "format"],
                "min_matches": 2,
                "expected_summary": "Concatenating `p_actor` into `EXECUTE` causes SQL injection; use `EXECUTE 'SELECT ... WHERE actor = $1' USING p_actor`.",
            },
        ],
    },
]
