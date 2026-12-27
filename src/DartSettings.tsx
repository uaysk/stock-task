import { useState, type FormEvent } from "react";
import { ChevronRight, KeyRound, LoaderCircle, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "@/components/ui/dialog";

export function DartSettings({ shortcut = false }: { shortcut?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ ok: false, text: "" });
  async function rotate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const get = (id: string) => (form.elements.namedItem(id) as HTMLInputElement).value.trim();
    const body = JSON.stringify({ current: get("currentDartKey"), new: get("dartKey") });
    form.reset();
    setBusy(true);
    setNotice({ ok: false, text: "" });
    try {
      const result = await fetch("/api/opendart/rotate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        credentials: "omit",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
      });
      const data = await result.json();
      setNotice({ ok: result.ok, text: data.message });
    } catch {
      setNotice({ ok: false, text: "서버 응답을 확인할 수 없어요. 잠시 후 다시 시도해 주세요." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog onOpenChange={() => setNotice({ ok: false, text: "" })}>
      <DialogTrigger asChild>
        <Button
          variant="secondary"
          className={shortcut ? "dart-shortcut" : "dart-link"}
          title="OpenDART API 키 변경"
        >
          <KeyRound />
          {shortcut ? "API 키" : "OpenDART API 키 변경"}
          {!shortcut && <ChevronRight className="ml-auto" />}
        </Button>
      </DialogTrigger>
      <DialogContent className="app-dialog dart-dialog" showCloseButton={false}>
        <header>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound size={19} />
            OpenDART API 키 변경
          </DialogTitle>
          <DialogClose className="icon-button" aria-label="닫기">
            <X size={21} />
          </DialogClose>
        </header>
        <DialogDescription>
          배당로그와 기업조회가 함께 쓰는 공시 수집용 키입니다. 새 키로 공시 조회에 성공하면 다음
          요청부터 적용됩니다.
        </DialogDescription>
        <form onSubmit={rotate} method="post" autoComplete="off" aria-busy={busy}>
          <label htmlFor="currentDartKey">현재 API 키</label>
          <Input
            id="currentDartKey"
            type="password"
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            required
            pattern="[a-zA-Z0-9]{40}"
            title="영문과 숫자 40자리"
            placeholder="현재 키 입력 (영문·숫자 40자)"
            disabled={busy}
          />
          <label htmlFor="dartKey">새 API 키</label>
          <Input
            id="dartKey"
            type="password"
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="new-password"
            required
            pattern="[a-zA-Z0-9]{40}"
            title="영문과 숫자 40자리"
            placeholder="새 키 입력 (영문·숫자 40자)"
            disabled={busy}
          />
          <Button type="submit" disabled={busy}>
            {busy ? (
              <>
                <LoaderCircle className="animate-spin" />
                확인 중
              </>
            ) : (
              "확인 후 교체"
            )}
          </Button>
          <p id="dartResult" role="status" className={notice.ok ? "saved" : "failed"}>
            {notice.text}
          </p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
