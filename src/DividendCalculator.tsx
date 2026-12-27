import { useState } from "react";
import { Calculator, ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import { dateFmt, fmt, won, type Stock } from "./lib/domain";

export function DividendCalculator({ s }: { s: Stock }) {
  const [basis, choose] = useState(""),
    [units, edit] = useState("");
  const options = s.events.flatMap((e) =>
    e.amount == null || !e.date
      ? []
      : [{ id: e.id + "/" + e.date, title: dateFmt(e.date) + " 기준일", amount: e.amount }],
  );
  if (s.annual != null) options.unshift({ id: "annual", title: "최근 1년 합계", amount: s.annual });
  if (!options.length) return null;
  const selected = basis ? options.find((o) => o.id === basis) : options[0];
  const shares = Number(units);
  return (
    <details className="payout">
      <summary>
        <Calculator size={16} />
        배당금 계산기
        <ChevronDown size={16} />
      </summary>
      <div className="payout-form">
        <label>
          계산 기준
          <select value={basis || options[0].id} onChange={(e) => choose(e.target.value)}>
            {!selected && (
              <option value={basis} disabled>
                기준일을 다시 선택해 주세요
              </option>
            )}
            {options.map((o) => (
              <option value={o.id} key={o.id}>
                {o.title} · {won(o.amount)}
              </option>
            ))}
          </select>
        </label>
        <label>
          주식 수
          <Input
            type="text"
            aria-label="계산할 주식 수"
            inputMode="numeric"
            placeholder="수량 입력"
            value={units}
            onChange={(e) => {
              const n = e.target.value.replaceAll(",", "").trim();
              if (/^\d{0,9}$/.test(n)) edit(n);
            }}
          />
        </label>
        <div className="payout-total">
          <span>
            {selected && shares > 0 ? won(selected.amount) + " × " + fmt(shares) + "주" : "세전 배당금"}
          </span>
          <output aria-label="세전 배당금">
            {selected && shares > 0 ? "세전 " + won(shares * selected.amount) : "–"}
          </output>
        </div>
        <p>
          각 기준일에 같은 수량을 보유했다고 가정한 단순 계산이에요. 세금은 반영하지 않으며 실제 지급액과
          다를 수 있어요.
        </p>
      </div>
    </details>
  );
}
