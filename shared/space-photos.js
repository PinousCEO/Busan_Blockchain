export const isFacadePhoto = photo => ['exterior', 'facade', 'front'].includes(photo?.kind);

export const demoPhoto = {
  kind: 'interior', url: '/space-demo.jpg', source: '예시 사진 · Nicholas Eckhart / CC BY 2.0',
  page: 'https://commons.wikimedia.org/wiki/File:Your_typical_plain_and_empty_RadioShack_in_Ashtabula,_Ohio_(2014-03-15_11.43.47_by_Nicholas_Eckhart).jpg'
};

export function comparisonPhotos(listing) {
  return (listing?.photos || []).filter(p =>
    p && !['floorplan', 'street', 'area'].includes(p.kind) &&
    typeof p.url === 'string' && (/^\/media\/uploads\/[\w.-]+$/.test(p.url) || /^https:\/\//i.test(p.url)));
}

