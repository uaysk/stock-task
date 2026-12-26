import { useState, type FormEvent } from "react";
import { ChevronDown, KeyRound, LoaderCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function DartSettings() {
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
    <details
      className="dart-settings"
      onToggle={(event) => {
        if (!event.currentTarget.open) event.currentTarget.querySelector("form")?.reset();
      }}
    >
      <summary>
        <KeyRound size={16} />
        OpenDART API 키 변경
        <ChevronDown size={16} />
      </summary>
      <form onSubmit={rotate} method="post" autoComplete="off">
        <p>두 사이트의 공시 수집에 함께 쓰는 키예요. 새 키로 조회에 성공하면 교체돼요.</p>
        <label htmlFor="currentDartKey">현재 API 키</label>
        <Input
          id="currentDartKey"
          type="password"
          autoComplete="off"
          required
          pattern="[a-zA-Z0-9]{40}"
          title="영문과 숫자 40자리"
          placeholder="현재 키 40자리"
          disabled={busy}
        />
        <label htmlFor="dartKey">새 API 키</label>
        <Input
          id="dartKey"
          type="password"
          autoComplete="new-password"
          required
          pattern="[a-zA-Z0-9]{40}"
          title="영문과 숫자 40자리"
          placeholder="새 키 40자리"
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
    </details>
  );
}
