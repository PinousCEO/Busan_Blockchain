export const isFacadePhoto = photo => ['exterior', 'facade', 'front'].includes(photo?.kind);

export const exampleBefore = '/space-examples/empty.webp';

export function comparisonPhotos(listing) {
  return (listing?.photos || []).filter(p =>
    p && !['floorplan', 'street', 'area'].includes(p.kind) &&
    typeof p.url === 'string' && (/^\/media\/uploads\/[\w-]+\.[\w]+$/.test(p.url) || /^https:\/\//i.test(p.url)));
}
