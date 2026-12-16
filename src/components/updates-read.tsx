"use client";

import { useEffect, useRef, useState } from "react";
import { saveUpdatesSeenAction } from "@/app/actions";
import { Badge } from "@/components/ui";

/**
 * Marks the updates read once the page is open in the browser. Doing it while
 * the server prepares the page would count a page loaded early, before a tap.
 */
export function MarkUpdatesRead({ ids }: { ids: string[] }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current || ids.length === 0) return;
    sent.current = true;
    void saveUpdatesSeenAction({ read: ids });
  }, [ids]);
  return null;
}

/** Stays until the person leaves the page, though opening it has already marked the update read. */
export function NewBadge({ isNew }: { isNew: boolean }) {
  const [show] = useState(isNew);
  return show ? <Badge tone="gold">New</Badge> : null;
}
