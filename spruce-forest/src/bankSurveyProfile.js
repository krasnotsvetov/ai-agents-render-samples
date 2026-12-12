// Use cumulative uphill distance to invert a scanned, possibly locally
// non-monotone bank. Its small depressions remain on the material skin: the
// moving front supplies displacement, never a replacement ground height.
const clip = (value, low, high) => Math.min(high, Math.max(low, value));
function sample(table, q) {
  const x = clip(q, 0, table.length - 1);
  const a = Math.min(table.length - 2, Math.floor(x));
  return table[a] + (x-a)*(table[a+1]-table[a]);
}
export function surveyedProfile(survey, s, width, pitch) {
  const n = Math.max(12, Math.ceil(width / Math.min(.05, pitch)));
  const dr = width/n;
  const height = Float64Array.from({length:n+1}, (_,k) => survey.height(s,k*dr));
  const ascent = new Float64Array(n+1);
  for(let k=1;k<=n;k++)
    ascent[k] = ascent[k-1] + Math.max(.002*dr, height[k]-height[k-1]);
  // The foot is the lower tenth of the relief, including the original bed
  // immediately channelward. It remains at its surveyed physical position.
  let toe=1;
  while(toe<n-1 && ascent[toe] < .09*ascent[n])toe++;
  const foot=toe*dr, toeHeight=height[toe], bed=height[0];
  const h=Math.max(.001,height[n]-toeHeight);
  const remaining=ascent[n]-ascent[toe];
  const surface = r => sample(height, r/dr) - bed;
  function elevation(r) {
    return clip((sample(ascent,r/dr)-ascent[toe])/remaining,0,1);
  }
  function radius(u) {
    if(u<=0)return foot;
    if(u>=1)return width;
    const target=ascent[toe]+u*remaining;
    let low=toe, high=n;
    while(high-low>1) {
      const mid=(low+high)>>1;
      if(ascent[mid]<target)low=mid;
      else high=mid;
    }
    return dr*(low+(target-ascent[low])/(ascent[high]-ascent[low]));
  }
  return {foot,h,surface,elevation,radius,bedHeight:r=>surface(Math.min(foot,r))};
}
