// Match only saved, currently planted records for the selected land and plot.
export function plantedGuidance(crops, landId, plotId = "all") {
  return crops.filter(crop => crop.land_id === landId && crop.status === "Planted" && (plotId === "all" || crop.plot_id === plotId));
}
