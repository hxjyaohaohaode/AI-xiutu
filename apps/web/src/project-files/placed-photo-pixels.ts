import {
  createRecipe,
  createRecipeV4,
  createHealingOperationV4,
  renderEditorRecipe,
  renderRecipe,
  type RGBAImage,
} from '@ai-xiutu/editor';
import type { PlacedPhotoEdit } from '@ai-xiutu/contracts';

export function placedPhotoPixels(source: RGBAImage, edit: PlacedPhotoEdit): RGBAImage {
  const {
    version,
    neutralReference,
    healing,
    rotation = 0,
    flipX = false,
    flipY = false,
    crop,
    curves,
    ...adjustments
  } = edit;
  const base = createRecipe({
    adjustments,
    ...(curves ? { curves } : {}),
    geometry: { rotation, flipX, flipY, crop: crop ?? null },
  });
  if (!healing) return renderRecipe(source, base);
  const side = Math.min(source.width, source.height);
  const repaired = renderEditorRecipe(
    source,
    createRecipeV4({
      healing: healing.points.map(({ x, y, radius }, i) =>
        createHealingOperationV4({
          id: 'spot-' + i,
          name: 'Spot repair',
          method: 'diffusion',
          iterations: 48,
          mask: {
            type: 'radial',
            centerX: x,
            centerY: y,
            radiusX: Math.max(0.0001, (radius * side) / source.width),
            radiusY: Math.max(0.0001, (radius * side) / source.height),
            feather: 0.35,
            invert: false,
          },
        }),
      ),
    }),
  );
  return renderRecipe(repaired, base);
}
