export const QUERY_KEYS = {
  nurserySheds: ["nursery", "sheds"],
  nurseryBatches: ["nursery", "batches"],
  nurseryOrders: ["nursery", "orders"],
  marketplaceListings: ["marketplace", "listings"],
  myListings: ["marketplace", "my-listings"],
  publicNurseries: ["marketplace", "nurseries"],
  marketplaceOrders: ["marketplace", "orders"],
  paymentConfig: ["marketplace", "payment-config"],
  wishlist: ["marketplace", "wishlist"],
  alerts: ["marketplace", "alerts"],
  soilTests: ["agronomy", "soil-tests"],
  fertigationPlans: ["agronomy", "fertigation-plans"],
};

export async function invalidateDomainQueries(queryClient, keys = []) {
  if (!queryClient) return;
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
