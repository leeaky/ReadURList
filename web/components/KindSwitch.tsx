"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setItemKind } from "@/app/actions";
import { KIND_NAMES, KINDS, kindOf, type Kind } from "@/lib/effort";
import type { ItemRow } from "@/lib/supabase";

/** Essay · Paper · Explore on a card (stage 20 (c)), in the library and on Unfetched. */
export function KindSwitch({ item }: { item: ItemRow }) {
  const kind = kindOf(item);
  const [pending, startChange] = useTransition();
  const router = useRouter();

  function choose(next: Kind) {
    if (next === kind || pending) return;
    startChange(async () => {
      if (await setItemKind(item.id, next)) {
        router.push(`/unfetched#item-${item.id}`); // shows where it went: Papers waiting
      }
    });
  }

  return (
    <div className="kind-switch" role="group" aria-label="Kind">
      {KINDS.map((option) => (
        <button
          key={option}
          type="button"
          className="btn btn-secondary"
          aria-pressed={kind === option}
          aria-disabled={pending} // not `disabled`: that would drop keyboard focus
          onClick={() => choose(option)}
        >
          {KIND_NAMES[option]}
        </button>
      ))}
    </div>
  );
}
