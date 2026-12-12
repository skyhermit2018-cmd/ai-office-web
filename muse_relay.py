#!/usr/bin/env python3
"""메타 뮤즈용 AI 비서실 릴레이 헬퍼 (표준 라이브러리만 사용).

뮤즈(메타 AI)가 60초마다 릴레이를 확인하고 답장을 남길 때 쓰는 도구입니다.
공용 키는 오직 환경변수 RELAY_SHARED_KEY 에서만 읽고, 화면·파일에 남기지 않습니다.

준비
    export RELAY_BASE_URL="https://ai-office-relay.onrender.com"
    export RELAY_SHARED_KEY="..."      # 금고에서 환경변수로만 주입

사용
    python3 muse_relay.py signal
    python3 muse_relay.py pending --source web --source agent-room
    python3 muse_relay.py pending --source pickle --limit 5 --json
    python3 muse_relay.py reply --id m_1a2b3c4d5e6f --text "답변 내용"
    echo "답변 내용" | python3 muse_relay.py reply --id m_1a2b3c4d5e6f
    python3 muse_relay.py feed --limit 30

종료 코드
    0 성공 · 1 일반 오류 · 2 요청 제한(429, Retry-After 초 뒤 재시도) · 3 설정 누락
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_RATE_LIMITED = 2
EXIT_CONFIG = 3

SOURCE_LABELS = {"web": "메타 뮤즈", "agent-room": "메타 뮤즈", "pickle": "피클"}


class RelayError(Exception):
    def __init__(self, message: str, code: int = EXIT_ERROR, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.retry_after = retry_after


def base_url_from(args: argparse.Namespace) -> str:
    url = (getattr(args, "base_url", None) or os.environ.get("RELAY_BASE_URL") or "").strip()
    if not url:
        raise RelayError("RELAY_BASE_URL 이 없습니다. 환경변수나 --base-url 로 지정하세요.", EXIT_CONFIG)
    return url.rstrip("/")


def shared_key() -> str:
    key = (os.environ.get("RELAY_SHARED_KEY") or "").strip()
    if not key:
        raise RelayError("RELAY_SHARED_KEY 가 없습니다. 금고에서 환경변수로 주입하세요.", EXIT_CONFIG)
    return key


def request(args: argparse.Namespace, method: str, path: str, payload: dict | None = None) -> dict:
    url = base_url_from(args) + path
    headers = {"X-API-Key": shared_key(), "Accept": "application/json"}
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=args.timeout) as response:
            body = response.read().decode("utf-8", "replace")
            return json.loads(body) if body.strip() else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        if exc.code == 429:
            retry_after = int(exc.headers.get("Retry-After") or 60)
            raise RelayError(f"요청 제한(429). {retry_after}초 뒤 다시 시도하세요.", EXIT_RATE_LIMITED, retry_after)
        detail = body
        try:
            parsed = json.loads(body)
            detail = parsed.get("detail") or body
        except json.JSONDecodeError:
            pass
        if exc.code == 401:
            raise RelayError("인증 실패(401). RELAY_SHARED_KEY 가 서버와 같은지 확인하세요.")
        if exc.code == 404:
            raise RelayError(f"항목을 찾을 수 없습니다(404): {detail}")
        raise RelayError(f"HTTP {exc.code}: {detail}")
    except urllib.error.URLError as exc:
        raise RelayError(f"연결 실패: {exc.reason}")


def print_json(data: dict) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def cmd_signal(args: argparse.Namespace) -> int:
    data = request(args, "GET", "/api/muse-chat/signal")
    if args.json:
        print_json(data)
        return EXIT_OK

    if not data.get("has_pending"):
        print("대기 중인 항목이 없습니다.")
    else:
        print(
            f"대기 {data.get('pending_count', 0)}건 "
            f"(뮤즈 {data.get('muse_pending', 0)} · 피클 {data.get('pickle_pending', 0)})"
        )
    if data.get("meeting_active"):
        print(
            f"진행 중인 회의: {data.get('active_meeting_id')} "
            f"턴 {data.get('active_meeting_turn')}/{data.get('active_meeting_max')}"
        )
    print(f"완료 {data.get('done_count', 0)}건 · 미확인 {data.get('unacked_count', 0)}건")
    return EXIT_OK


def cmd_pending(args: argparse.Namespace) -> int:
    sources: list[str] = []
    for raw in args.source or []:
        sources.extend(part.strip() for part in raw.replace(";", ",").split(",") if part.strip())
    query: dict[str, str] = {"limit": str(args.limit)}
    path = "/api/muse-chat/pending"
    if sources:
        query["source"] = ",".join(sources)
    data = request(args, "GET", f"{path}?{urllib.parse.urlencode(query)}")

    if args.json:
        print_json(data)
        return EXIT_OK

    items = data.get("items") or []
    if not items:
        print("대기 중인 항목이 없습니다.")
        return EXIT_OK

    for index, item in enumerate(items, start=1):
        label = SOURCE_LABELS.get(item.get("source", ""), item.get("source", "?"))
        turn = ""
        if item.get("meeting_id"):
            turn = f" · 회의 {item.get('turn_index')}/{item.get('max_turns')}"
        print(f"[{index}] {item.get('id')} → {label}{turn} ({item.get('created_at')})")
        if item.get("meeting_id"):
            print(f"    주제: {item.get('topic')}")
        print("    " + str(item.get("message", "")).replace("\n", "\n    "))
        print()
    print(f"총 {data.get('count', len(items))}건")
    return EXIT_OK


def read_reply_text(args: argparse.Namespace) -> str:
    if args.text:
        return args.text
    if args.text_file:
        with open(args.text_file, "r", encoding="utf-8") as handle:
            return handle.read()
    if not sys.stdin.isatty():
        return sys.stdin.read()
    raise RelayError("답변 내용이 없습니다. --text, --text-file 또는 표준입력으로 넘겨주세요.", EXIT_CONFIG)


def cmd_reply(args: argparse.Namespace) -> int:
    text = read_reply_text(args).strip()
    if not text:
        raise RelayError("답변이 비어 있습니다.", EXIT_CONFIG)

    data = request(args, "POST", "/api/muse-chat/reply", {"id": args.id, "reply": text})
    if args.json:
        print_json(data)
        return EXIT_OK

    if data.get("duplicate"):
        print("이미 답변한 항목입니다. 다음 턴은 만들지 않았습니다.")
    else:
        print("답변을 등록했습니다.")

    nxt = data.get("next")
    if nxt:
        label = SOURCE_LABELS.get(nxt.get("source", ""), nxt.get("source", "?"))
        print(
            f"다음 턴 생성: 회의 {nxt.get('turn_index')}/{nxt.get('max_turns')} → {label} "
            f"(id {nxt.get('id')})"
        )
    elif data.get("finished"):
        print("회의가 끝났습니다. (마지막 턴)")
    else:
        print("다음 턴 없음.")
    return EXIT_OK


def cmd_feed(args: argparse.Namespace) -> int:
    data = request(args, "GET", f"/api/agent-chat/feed?limit={args.limit}")
    if args.json:
        print_json(data)
        return EXIT_OK

    items = data.get("items") or []
    if not items:
        print("대화 기록이 없습니다.")
        return EXIT_OK

    for item in items:
        label = SOURCE_LABELS.get(item.get("source", ""), item.get("source", "?"))
        turn = ""
        if item.get("meeting_id"):
            turn = f" [회의 {item.get('turn_index')}/{item.get('max_turns')}]"
        state_text = "대기" if item.get("status") == "pending" else "완료"
        print(f"· {item.get('created_at')} {label}{turn} {state_text}")
        print(f"  지시: {str(item.get('message', '')).splitlines()[0]}")
        if item.get("reply"):
            reply_line = str(item.get("reply")).splitlines()[0]
            print(f"  답변: {reply_line}")
    print(f"\n총 {data.get('count', len(items))}건")
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="muse_relay.py",
        description="AI 비서실 릴레이 헬퍼 (signal / pending / reply / feed)",
    )
    parser.add_argument("--base-url", help="릴레이 주소 (기본: 환경변수 RELAY_BASE_URL)")
    parser.add_argument("--timeout", type=int, default=20, help="요청 타임아웃 초 (기본 20)")
    parser.add_argument("--json", action="store_true", help="원본 JSON 그대로 출력")

    sub = parser.add_subparsers(dest="command", required=True)

    signal = sub.add_parser("signal", help="대기 신호만 확인", parents=[_json_parent()])
    signal.set_defaults(func=cmd_signal)

    pending = sub.add_parser("pending", help="대기 중인 항목 읽기", parents=[_json_parent()])
    pending.add_argument("--source", action="append", help="web / agent-room / pickle (콤마·반복 가능)")
    pending.add_argument("--limit", type=int, default=20)
    pending.set_defaults(func=cmd_pending)

    reply = sub.add_parser("reply", help="항목에 답변 달기", parents=[_json_parent()])
    reply.add_argument("--id", required=True)
    reply.add_argument("--text", help="답변 본문")
    reply.add_argument("--text-file", help="답변 본문 파일 (UTF-8)")
    reply.set_defaults(func=cmd_reply)

    feed = sub.add_parser("feed", help="대화 전체 읽기(읽기 전용)", parents=[_json_parent()])
    feed.add_argument("--limit", type=int, default=30)
    feed.set_defaults(func=cmd_feed)

    return parser


def _json_parent() -> argparse.ArgumentParser:
    parent = argparse.ArgumentParser(add_help=False)
    parent.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="원본 JSON 그대로 출력")
    return parent


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not hasattr(args, "json"):
        args.json = False
    try:
        return int(args.func(args))
    except RelayError as exc:
        print(f"오류: {exc}", file=sys.stderr)
        return exc.code
    except KeyboardInterrupt:
        return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main())
