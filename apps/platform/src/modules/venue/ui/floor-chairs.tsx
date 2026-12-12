import { chairSize, chairSpots, type PlacedTable } from "../domain/floor";

/**
 * RES-21 · las sillas de una mesa, como en la demo de la web: rectángulos pequeños alrededor, uno por
 * plaza. Se dibujan dentro del grupo ya girado de la mesa, así giran con ella. Solo decoran: aria-hidden.
 */
export function TableChairs({ table, seats, className }: { table: Pick<PlacedTable, "width" | "height" | "shape">; seats: number; className: string }) {
  const { long, deep } = chairSize(table);
  return (
    <g aria-hidden="true" className={className}>
      {chairSpots(table, seats).map((spot, i) => {
        const w = spot.rotation === 0 ? long : deep;
        const h = spot.rotation === 0 ? deep : long;
        return <rect key={i} x={spot.x - w / 2} y={spot.y - h / 2} width={w} height={h} rx={Math.min(w, h) / 2.5} />;
      })}
    </g>
  );
}
