export function summarizeFarmerDashboard(crops = [], orders = []) {
  const planted = crops.filter(crop => crop.status === "Planted");
  const planned = crops.filter(crop => crop.status === "Planned");
  const open = orders.filter(order => ["requested", "confirmed", "ready"].includes(order.status));
  const ready = open.filter(order => order.status === "ready");
  const unpaid = open.filter(order => ["unpaid", "failed", "processing"].includes(order.payment_status));
  const review = orders.filter(order => order.status === "delivered" && !order.reviewed);
  return { planted, planned, open, ready, unpaid, review };
}
