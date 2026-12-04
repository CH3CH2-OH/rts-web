export function fortressCellAllowed(cell) {
  if (!cell) return false;
  return cell.cityIndex === cell.targetIndex && cell.cityIndex >= 0 && cell.core !== true && cell.occupied !== true;
}
