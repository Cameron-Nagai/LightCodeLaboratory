import { useEffect, useRef, type ComponentProps } from 'react';
import { usePhoneLayout } from './usePhoneLayout';

// Reuse the table's actual headings (including units) on each phone card.
// Keep each input in its original cell so changing orientation preserves edits.
export function PlanTable(props: ComponentProps<'table'>) {
  const ref = useRef<HTMLTableElement>(null);
  const phone = usePhoneLayout();
  useEffect(() => {
    const table = ref.current;
    if (!phone || !table?.tHead) return;
    const labels = Array.from(table.tHead.rows[0].cells, th => th.textContent ?? '');
    for (const body of table.tBodies) {
      for (const row of body.rows) {
        for (const cell of row.cells) {
          const label = labels[cell.cellIndex];
          if (cell.colSpan === 1 && cell.dataset.label !== label) cell.dataset.label = label;
        }
      }
    }
  });
  return <table {...props} ref={ref} data-cards={phone || undefined} />;
}
