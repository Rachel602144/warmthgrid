'use client';

import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/kit';
import { itemLabel } from '@/lib/format';
import type { Task } from '@/lib/types';

/**
 * Volunteer drives already coordinate on WhatsApp. Instead of replacing the group chat,
 * WarmthGrid posts into it: one tap builds a message listing open runs with a link to
 * claim them, where the exactly-once rule applies.
 */
export function ShareRuns({ tasks }: { tasks: Task[] }) {
  const open = tasks.filter((t) => t.status === 'OPEN');

  const share = () => {
    const shown = open.slice(0, 10);
    const lines = shown.map((t) => `• ${t.qty} ${itemLabel(t.item, t.qty)}: ${t.pointName} → ${t.shelterName}`);
    const more = open.length > shown.length ? `\n…and ${open.length - shown.length} more` : '';
    const link = `${window.location.origin}/app/#volunteer`;
    const text =
      `WarmthGrid: ${open.length} run${open.length === 1 ? '' : 's'} need a volunteer\n\n` +
      `${lines.join('\n')}${more}\n\n` +
      `Claim one here. Each run can only be claimed once, so nobody makes a wasted trip:\n${link}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={open.length === 0}
      onClick={share}
      title={open.length ? 'Post the open runs to your volunteer WhatsApp group' : 'No open runs to share'}
    >
      <Share2 className="h-4 w-4" /> Share open runs on WhatsApp
    </Button>
  );
}
