self.onmessage = ({data: {pixels, W, H, recipe}}) => {
  try {
    const result = processRaster(pixels, W, H, recipe);
    self.postMessage(result, [result.burn.buffer, result.mask.buffer, result.enhanced.buffer, result.coverage.buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
