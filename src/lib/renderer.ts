/*
 * WebGL 2 color renderer, multi-pass:
 *   1. grade     – lens distortion + chromatic aberration sampling, color grade, detail (sharpness, clarity, texture, denoise, glow)
 *   2. diffusion – soft-threshold prefilter and a dual-filter blur pyramid (optical diffusion / Pro-Mist)
 *   3. streak    – thresholded highlights stretched horizontally (anamorphic flare)
 *   4. composite – diffusion, anamorphic flare, haze/flare light, vignette and film grain
 * Exported video frames come in and go out as NV12: two extra passes convert them on the graphics card.
 * The same class renders the preview, the look thumbnails and every exported photo / video frame.
 */
import { effectiveSettings, hueRGB, hslBands, curveChannels, type Enabled, type Lut, type Settings } from './color';
export { geometry } from './geometry';

const vertex = `#version 300 es
in vec2 position;
out vec2 uv;
void main(){ uv=position*.5+.5; gl_Position=vec4(position,0,1); }`;

const gradeFragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;
out vec4 outColor;
uniform sampler2D image;
uniform sampler3D lut;
uniform vec2 resolution;
uniform float lutSize,glow,sharpness,split,intensity;
uniform int compare,bypass,flipY,rotation;
uniform vec2 crop;
uniform float exposureFactor,contrastFactor,saturationFactor,gammaFactor,temperature,tint,fade,shadowLift,highLift;
uniform vec3 shadowColor,midColor,highColor,lutDomainMin,lutDomainMax;
uniform int lutEnabled;
uniform float brightness,whiteLift,blackLift,vibrance,hueShift,dehaze,clarity,textureAmount,denoise,glowRadius;
uniform vec3 channelGains,hslAdjust[8],curveMaster,curveRed,curveGreen,curveBlue;
uniform int hslEnabled,curvesEnabled,flipHorizontal,flipVertical;
uniform float distortion,aberration,frameAspect;
const vec2 bandInfo[8]=vec2[8](${hslBands.map((b) => 'vec2(' + b.hue.toFixed(1) + ',' + b.radius.toFixed(1) + ')').join(',')});
vec3 toHsl(vec3 c){
 c=clamp(c,0.,1.);float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b)),d=hi-lo,l=(hi+lo)*.5;if(d<.000000001)return vec3(0.,0.,l);
 float h=hi==c.r?(c.g-c.b)/d+(c.g<c.b?6.:0.):hi==c.g?(c.b-c.r)/d+2.:(c.r-c.g)/d+4.;return vec3(h*60.,d/(1.-abs(2.*l-1.)),l);
}
vec3 fromHsl(vec3 hsl){
 float h=mod(mod(hsl.x,360.)+360.,360.),c=(1.-abs(2.*hsl.z-1.))*hsl.y,x=c*(1.-abs(mod(h/60.,2.)-1.)),m=hsl.z-c*.5;
 vec3 a=h<60.?vec3(c,x,0.):h<120.?vec3(x,c,0.):h<180.?vec3(0.,c,x):h<240.?vec3(0.,x,c):h<300.?vec3(x,0.,c):vec3(c,0.,x);return a+m;
}
vec3 mixHsl(vec3 c){
 vec3 hsl=toHsl(c),shift=vec3(0.);float total=0.;
 for(int i=0;i<8;i++){float w=clamp(1.-abs(mod(hsl.x-bandInfo[i].x+540.,360.)-180.)/bandInfo[i].y,0.,1.);w=w*w*(3.-2.*w);total+=w;shift+=hslAdjust[i]*w;}
 shift/=max(total,.00001);return fromHsl(vec3(hsl.x+hueShift+shift.x,clamp(hsl.y*(1.+shift.y/100.),0.,1.),clamp(hsl.z+shift.z*.003,0.,1.)));
}
float toneCurve(float x,vec3 points){
 vec3 y=clamp(vec3(.25,.5,.75)+points*.0025,0.,1.);float t=clamp(x,0.,1.)*4.;
 if(t<1.)return mix(0.,y.x,t);if(t<2.)return mix(y.x,y.y,t-1.);if(t<3.)return mix(y.y,y.z,t-2.);return mix(y.z,1.,t-3.);
}
vec2 sourceUV(vec2 p){
 if(flipHorizontal==1)p.x=1.-p.x;if(flipVertical==1)p.y=1.-p.y;
 p=(p-.5)*crop+.5;
 if(rotation==1)p=vec2(p.y,1.-p.x);
 if(rotation==2)p=1.-p;
 if(rotation==3)p=vec2(1.-p.y,p.x);
 if(flipY==1)p.y=1.-p.y;
 return p;
}
// Radial lens distortion in the output frame. k>0: barrel (bulging), k<0: pincushion. Barrel zooms in so no border appears.
vec2 lensUV(vec2 q){
 if(distortion==0.)return q;
 vec2 corner=vec2(frameAspect*.5,.5),d=(q-.5)*vec2(frameAspect,1.);
 float r2=dot(d,d)/dot(corner,corner),fill=distortion>0.?1./(1.+distortion):1.;
 d*=(1.+distortion*r2)*fill;
 return d/vec2(frameAspect,1.)+.5;
}
vec3 grade(vec3 original){
 vec3 c=original*exposureFactor+vec3(temperature+tint*.4,-tint,-temperature);
 c=((c+brightness)*channelGains-vec3(.7)*dehaze)/(1.-dehaze);
 float y=dot(c,vec3(.2126,.7152,.0722));
 float l=clamp(y,0.,1.);
 c+=shadowLift*pow(1.-l,2.)+highLift*l*l+blackLift*pow(1.-l,4.)+whiteLift*pow(l,4.);
 c=(c-.5)*contrastFactor+.5;
 if(hslEnabled==1)c=mixHsl(c);
 y=dot(c,vec3(.2126,.7152,.0722));
 float saturation=saturationFactor*(1.+vibrance*(1.-clamp(max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)),0.,1.))*.9);
 c=vec3(y)+(c-y)*saturation;
 l=clamp(y,0.,1.);
 c=pow(clamp(c,0.,1.),vec3(gammaFactor));
 c+=shadowColor*pow(1.-l,2.)+midColor*(1.-abs(l*2.-1.))+highColor*l*l;
 c=clamp(c*(1.-fade)+fade,0.,1.);
 if(curvesEnabled==1)c=vec3(toneCurve(toneCurve(c.r,curveMaster),curveRed),toneCurve(toneCurve(c.g,curveMaster),curveGreen),toneCurve(toneCurve(c.b,curveMaster),curveBlue));
 if(lutEnabled==1){
   vec3 pos=clamp((c-lutDomainMin)/(lutDomainMax-lutDomainMin),0.,1.);
   c=texture(lut,(pos*(lutSize-1.)+.5)/lutSize).rgb;
 }
 return clamp(mix(original,c,intensity),0.,1.);
}
void main(){
 vec4 orig=texture(image,sourceUV(uv));
 if(bypass==1||(compare==1&&uv.x<split)){outColor=orig;return;}
 vec2 q=lensUV(uv),p=sourceUV(q);
 vec4 src=texture(image,p);
 if(aberration!=0.){
   vec2 dir=(q-.5)/(1.+abs(aberration));
   src.r=texture(image,sourceUV(.5+dir*(1.+aberration))).r;
   src.g=texture(image,sourceUV(.5+dir)).g;
   src.b=texture(image,sourceUV(.5+dir*(1.-aberration))).b;
 }
 vec3 c=grade(src.rgb);
 vec2 pixel=1./resolution;
 if(sharpness>0.||glow>0.){
   vec3 blur=vec3(0.);
   for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)blur+=grade(texture(image,p+vec2(float(x),float(y))*pixel*(1.+glow*.08)*(.5+glowRadius*.01)).rgb)/9.;
   c+=(c-blur)*sharpness*.014*intensity;
   c=mix(c,1.-(1.-c)*(1.-blur),glow*.004*intensity);
 }
 if(textureAmount!=0.||denoise>0.){
   vec3 fine=(c+grade(texture(image,p+vec2(pixel.x,0.)).rgb)+grade(texture(image,p-vec2(pixel.x,0.)).rgb)+grade(texture(image,p+vec2(0.,pixel.y)).rgb)+grade(texture(image,p-vec2(0.,pixel.y)).rgb))/5.;
   float edge=1.-smoothstep(.02,.18,length(c-fine));c=mix(c,fine,denoise*.006*edge*intensity);c+=(c-fine)*textureAmount*.014*intensity;
 }
 if(clarity!=0.){
   vec3 wide=(grade(texture(image,p+vec2(pixel.x*12.,0.)).rgb)+grade(texture(image,p-vec2(pixel.x*12.,0.)).rgb)+grade(texture(image,p+vec2(0.,pixel.y*12.)).rgb)+grade(texture(image,p-vec2(0.,pixel.y*12.)).rgb))/4.;c+=(c-wide)*clarity*.012*intensity;
 }
 outColor=vec4(clamp(c,0.,1.),orig.a);
}`;

// Soft-knee highlight extraction with a 4-tap box downsample.
const prefilterFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D tex;uniform vec2 texel;uniform float threshold,knee;uniform int desaturate;
void main(){
 vec3 s=(texture(tex,uv+texel*vec2(-.5,-.5)).rgb+texture(tex,uv+texel*vec2(.5,-.5)).rgb+texture(tex,uv+texel*vec2(-.5,.5)).rgb+texture(tex,uv+texel*vec2(.5,.5)).rgb)*.25;
 float br=max(s.r,max(s.g,s.b));
 vec3 c;
 if(desaturate==1){
   // Anamorphic streaks: only the brightest points, with a steep (squared) response.
   float x=max(0.,br-threshold)/max(.0001,1.-threshold);
   c=s*(x*x)/max(br,.00001);
   c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),.65);
 }else{
   float soft=clamp(br-threshold+knee,0.,2.*knee);soft=soft*soft/(4.*knee+.00001);
   c=s*max(soft,br-threshold)/max(br,.00001);
 }
 outColor=vec4(c,1.);
}`;
const downFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 texel;
void main(){
 vec3 sum=texture(tex,uv).rgb*4.;
 sum+=texture(tex,uv-texel).rgb+texture(tex,uv+texel).rgb+texture(tex,uv+vec2(texel.x,-texel.y)).rgb+texture(tex,uv-vec2(texel.x,-texel.y)).rgb;
 outColor=vec4(sum/8.,1.);
}`;
const upFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 texel;
void main(){
 vec2 h=texel;
 vec3 sum=texture(tex,uv+vec2(-h.x*2.,0.)).rgb+texture(tex,uv+vec2(-h.x,h.y)).rgb*2.+texture(tex,uv+vec2(0.,h.y*2.)).rgb+texture(tex,uv+vec2(h.x,h.y)).rgb*2.
   +texture(tex,uv+vec2(h.x*2.,0.)).rgb+texture(tex,uv+vec2(h.x,-h.y)).rgb*2.+texture(tex,uv+vec2(0.,-h.y*2.)).rgb+texture(tex,uv+vec2(-h.x,-h.y)).rgb*2.;
 outColor=vec4(sum/12.,1.);
}`;
const streakFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 texel;uniform float stepSize,falloff;
void main(){
 vec3 sum=vec3(0.);float total=0.;
 for(int i=-7;i<=7;i++){float w=exp(-abs(float(i))*falloff);sum+=texture(tex,uv+vec2(float(i)*stepSize*texel.x,0.)).rgb*w;total+=w;}
 outColor=vec4(sum/total*1.6,1.);
}`;
const compositeFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D baseTex,bloomTex,streakTex;
uniform vec2 resolution;
uniform float intensity,split,seed,frameAspect;
uniform int compare,bypass,bloomOn,streakOn;
uniform float vignette,vignetteMidpoint,vignetteSoftness,vignetteRoundness,grain,grainSize,grainColor;
uniform float diffusionAmount,flareAmount,hazeAmount,hazeSize;
uniform vec2 hazePos;uniform vec3 hazeColor,flareColor;
float rand(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233))+seed)*43758.5453);}
void main(){
 vec4 base=texture(baseTex,uv);vec3 c=base.rgb;
 if(bypass==1||(compare==1&&uv.x<split)){outColor=base;return;}
 if(bloomOn==1&&diffusionAmount>0.){
   vec3 d=texture(bloomTex,uv).rgb;
   c=1.-(1.-c)*(1.-clamp(d*diffusionAmount*3.2,0.,1.));
   c=mix(c,mix(c,d+c*.6,.5),diffusionAmount*.3);
 }
 if(streakOn==1&&flareAmount>0.){
   vec3 s=texture(streakTex,uv).rgb;
   c+=s*flareColor*flareAmount*1.5;
 }
 if(hazeAmount>0.){
   vec2 d=(uv-hazePos)*vec2(frameAspect,1.);
   float g=exp(-dot(d,d)/(hazeSize*hazeSize));
   float veil=hazeAmount*(.1+.45*g);
   c=mix(c,c*(1.-veil)+hazeColor*veil,.85);
   c=1.-(1.-c)*(1.-hazeColor*g*hazeAmount*1.15);
 }
 float roundness=exp2((vignetteRoundness-50.)/100.);
 float dist=length((uv-.5)*vec2(roundness,1./roundness)*1.41421356)*exp2((50.-vignetteMidpoint)/50.);
 c*=1.-vignette*.009*pow(clamp(dist,0.,1.),1.7+(50.-vignetteSoftness)*.028)*intensity;
 vec2 noiseUV=uv*resolution;if(grainSize!=50.){float size=exp2((grainSize-50.)/25.);noiseUV=floor(noiseUV/size)*size;}
 vec3 noise=mix(vec3(rand(noiseUV)),vec3(rand(noiseUV),rand(noiseUV+vec2(37.,19.)),rand(noiseUV+vec2(11.,53.))),grainColor*.01);
 c+=(noise-.5)*grain*.0025*intensity;
 outColor=vec4(clamp(c,0.,1.),base.a);
}`;

/*
 * Motion blur from optical flow (concept of ReVisionFX RSMB).
 *   luma   – anti-aliased luminance of the graded frame at the analysis resolution
 *   flow   – coarse-to-fine block matching on a 4-level pyramid, sub-pixel refinement
 *   smooth – edge-aware smoothing of the vector field (confidence = local texture)
 *   max    – neighbourhood maximum vector, so fast objects smear over static background
 *   mblur  – reconstruction filter along the vectors with foreground / background separation
 * Vectors are stored in uv units, packed on 16 bits per axis in RGBA8 targets (works on every WebGL 2 GPU).
 */
const flowCodec = `
uniform float range;
vec2 dec(vec4 c){vec4 b=floor(c*255.+.5);return((vec2(b.r*256.+b.g,b.b*256.+b.a)/65535.)*2.-1.)*range;}
vec4 enc(vec2 v){vec2 n=floor(clamp(v/range*.5+.5,0.,1.)*65535.+.5);vec2 hi=floor(n/256.);return vec4(hi.x,n.x-hi.x*256.,hi.y,n.y-hi.y*256.)/255.;}
vec2 flowAt(sampler2D t,vec2 p){
 ivec2 s=textureSize(t,0);vec2 q=p*vec2(s)-.5,f=fract(q);ivec2 i=ivec2(floor(q)),m=s-1;
 vec2 a=dec(texelFetch(t,clamp(i,ivec2(0),m),0)),b=dec(texelFetch(t,clamp(i+ivec2(1,0),ivec2(0),m),0));
 vec2 c=dec(texelFetch(t,clamp(i+ivec2(0,1),ivec2(0),m),0)),d=dec(texelFetch(t,clamp(i+ivec2(1,1),ivec2(0),m),0));
 return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}`;
const lumaFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 footprint;
void main(){
 float l=0.;
 for(int y=0;y<4;y++)for(int x=0;x<4;x++)l+=dot(textureLod(tex,uv+(vec2(float(x),float(y))/3.-.5)*footprint,0.).rgb,vec3(.2126,.7152,.0722));
 outColor=vec4(vec3(l/16.),1.);
}`;
const flowFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D currTex,prevTex,coarseTex;uniform int useCoarse,radius;
${flowCodec}
float cost(ivec2 p,vec2 d,ivec2 m,float cur[25],vec2 size){
 float sad=0.;int k=0;
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){sad+=abs(textureLod(prevTex,(vec2(p+ivec2(x,y))+d+.5)/size,0.).r-cur[k]);k++;}
 return sad;
}
void main(){
 ivec2 s=textureSize(currTex,0),m=s-1,p=ivec2(gl_FragCoord.xy);vec2 size=vec2(s);
 float cur[25];int k=0;
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){cur[k]=texelFetch(currTex,clamp(p+ivec2(x,y),ivec2(0),m),0).r;k++;}
 vec2 guess=vec2(0.);
 float best=1e9;vec2 bestD=guess;
 for(int dy=-8;dy<=8;dy++){if(abs(dy)>radius)continue;
  for(int dx=-8;dx<=8;dx++){if(abs(dx)>radius)continue;
   vec2 d=guess+vec2(float(dx),float(dy));
   // Ties (flat areas) keep the coarse estimate; at the coarsest level, no motion.
   float c=cost(p,d,m,cur,size)+.03*length(vec2(float(dx),float(dy)))+(useCoarse==1?0.:.012*length(d));
   if(c<best){best=c;bestD=d;}
  }}
 // Sub-pixel refinement: parabola through the neighbouring costs.
 float cx0=cost(p,bestD-vec2(1,0),m,cur,size),cx1=cost(p,bestD+vec2(1,0),m,cur,size);
 float cy0=cost(p,bestD-vec2(0,1),m,cur,size),cy1=cost(p,bestD+vec2(0,1),m,cur,size);
 float c0=cost(p,bestD,m,cur,size);
 float denx=cx0-2.*c0+cx1,deny=cy0-2.*c0+cy1;
 vec2 sub=vec2(denx>.0001?clamp(.5*(cx0-cx1)/denx,-.5,.5):0.,deny>.0001?clamp(.5*(cy0-cy1)/deny,-.5,.5):0.);
 outColor=enc((bestD+sub)/size);
}`;
// Pyramidal Lucas–Kanade refinement (finer levels): solves the regularised 2×2 structure-tensor system a few times.
// Along an edge only the perpendicular motion is measurable: the regularisation keeps the coarse estimate for the rest.
const lkFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D currTex,prevTex,coarseTex;uniform int iterations;uniform float lambda,maxLen;
${flowCodec}
void main(){
 vec2 size=vec2(textureSize(currTex,0)),px=gl_FragCoord.xy;
 vec2 d=flowAt(coarseTex,uv)*size,g0=d;
 float gx[25],gy[25],i0[25],wt[25];float a=0.,b=0.,c=0.;int k=0;
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){
  vec2 q=px+vec2(float(x),float(y));
  float w=exp(-float(x*x+y*y)/5.);
  float ix=(textureLod(currTex,(q+vec2(1.,0.))/size,0.).r-textureLod(currTex,(q-vec2(1.,0.))/size,0.).r)*.5;
  float iy=(textureLod(currTex,(q+vec2(0.,1.))/size,0.).r-textureLod(currTex,(q-vec2(0.,1.))/size,0.).r)*.5;
  gx[k]=ix;gy[k]=iy;i0[k]=textureLod(currTex,q/size,0.).r;wt[k]=w;
  a+=w*ix*ix;b+=w*ix*iy;c+=w*iy*iy;k++;
 }
 a+=lambda;c+=lambda;float det=a*c-b*b;
 for(int it=0;it<8;it++){
  if(it>=iterations)break;
  float bx=0.,by=0.;
  for(int j=0;j<25;j++){
   vec2 q=px+vec2(float(j%5-2),float(j/5-2));
   float t=textureLod(prevTex,(q+d)/size,0.).r-i0[j];
   bx+=wt[j]*gx[j]*t;by+=wt[j]*gy[j]*t;
  }
  vec2 delta=-vec2(c*bx-b*by,a*by-b*bx)/max(det,1e-12);
  delta=clamp(delta,vec2(-2.),vec2(2.));
  d+=delta;
  if(dot(delta,delta)<1e-4)break;
 }
 // Safeguard (fine periodic textures, noise): keep whichever of the result, the coarse guess and no motion matches best.
 float e1=0.,eg=0.,ez=0.;
 for(int j=0;j<25;j++){
  vec2 q=px+vec2(float(j%5-2),float(j/5-2));
  e1+=wt[j]*abs(textureLod(prevTex,(q+d)/size,0.).r-i0[j]);
  eg+=wt[j]*abs(textureLod(prevTex,(q+g0)/size,0.).r-i0[j]);
  ez+=wt[j]*abs(textureLod(prevTex,q/size,0.).r-i0[j]);
 }
 if(eg<=e1*1.05+.002)d=g0;
 if(ez<=min(e1,eg)*1.1+.004)d=vec2(0.);
 float l=length(d/size);if(l>maxLen)d*=maxLen/l;
 outColor=enc(d/size);
}`;
// 3×3 vector median: removes isolated wrong vectors (flat areas, compression noise) before they spread.
const medianFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D flowTex;
${flowCodec}
void main(){
 ivec2 s=textureSize(flowTex,0),m=s-1,p=ivec2(gl_FragCoord.xy);
 vec2 v[9];int k=0;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){v[k]=dec(texelFetch(flowTex,clamp(p+ivec2(x,y),ivec2(0),m),0));k++;}
 float best=1e9;vec2 bv=v[4];
 for(int i=0;i<9;i++){float d=0.;for(int j=0;j<9;j++)d+=length(v[i]-v[j]);if(d<best){best=d;bv=v[i];}}
 outColor=enc(bv);
}`;
const smoothFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D flowTex,lumaTex;uniform int stepSize;uniform float similarity;
${flowCodec}
float lum(ivec2 q,ivec2 m){return texelFetch(lumaTex,clamp(q,ivec2(0),m),0).r;}
void main(){
 ivec2 s=textureSize(flowTex,0),m=s-1,p=ivec2(gl_FragCoord.xy);
 float lp=lum(p,m);vec2 sum=vec2(0.);float total=0.;
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){
  ivec2 q=clamp(p+ivec2(x,y)*stepSize,ivec2(0),m);
  float lq=lum(q,m),grad=abs(lum(q+ivec2(1,0),m)-lum(q-ivec2(1,0),m))+abs(lum(q+ivec2(0,1),m)-lum(q-ivec2(0,1),m));
  float w=exp(-float(x*x+y*y)/4.5)*exp(-(lq-lp)*(lq-lp)/similarity)*(.0008+grad*grad*4.);
  sum+=dec(texelFetch(flowTex,q,0))*w;total+=w;
 }
 outColor=enc(sum/max(total,1e-6));
}`;
const maxFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D flowTex;uniform int stepSize;
${flowCodec}
void main(){
 ivec2 s=textureSize(flowTex,0),m=s-1,p=ivec2(gl_FragCoord.xy);
 vec2 best=vec2(0.);float len=-1.;
 for(int y=-4;y<=4;y++)for(int x=-4;x<=4;x++){vec2 v=dec(texelFetch(flowTex,clamp(p+ivec2(x,y)*stepSize,ivec2(0),m),0));float l=dot(v,v);if(l>len){len=l;best=v;}}
 outColor=enc(best);
}`;
const mblurFragment = `#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D baseTex,flowTex,maxTex;
uniform vec2 resolution;uniform float vecScale,softDepth,threshold,maxLen,split,seed;uniform int samples,compare,bypass,showVectors;
${flowCodec}
vec2 motion(vec2 p){
 vec2 v=flowAt(flowTex,p);float l=length(v);
 if(l>maxLen)v*=maxLen/l;
 // Threshold in uv units: tiny vectors (noise, compression) do not blur.
 return v*smoothstep(threshold*.5,threshold,l)*vecScale;
}
float cone(float d,float r){return clamp(1.-d/r,0.,1.);}
float cylinder(float d,float r){return 1.-smoothstep(.95*r,1.05*r,d);}
vec3 hue(float h){return clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);}
void main(){
 vec4 base=textureLod(baseTex,uv,0.);
 if(bypass==1||(compare==1&&uv.x<split)){outColor=base;return;}
 vec2 vX=motion(uv)*.5;
 vec2 vN=dec(texelFetch(maxTex,clamp(ivec2(uv*vec2(textureSize(maxTex,0))),ivec2(0),textureSize(maxTex,0)-1),0));
 float nl=length(vN);if(nl>maxLen)vN*=maxLen/nl;
 vN*=vecScale*.5;
 float lenX=max(length(vX*resolution),.5),lenN=length(vN*resolution);
 vec3 c=base.rgb;
 if(lenN>=.5){
  float total=1./lenX;vec3 sum=c*total;
  float jitter=fract(sin(dot(uv*resolution,vec2(12.9898,78.233))+seed)*43758.5453)-.5;
  for(int i=0;i<64;i++){
   if(i>=samples)break;
   float t=mix(-1.,1.,(float(i)+.5+jitter*.9)/float(samples));
   // Alternate between the neighbourhood and the pixel's own direction (better on curved motion).
   vec2 dir=(i%2==1&&lenX>1.)?vX:vN;
   vec2 Y=uv+dir*t;
   float d=length(dir*t*resolution),lenY=max(length(motion(Y)*.5*resolution),.5);
   float f=clamp(.5+(lenY-lenX)/softDepth,0.,1.),b=clamp(.5+(lenX-lenY)/softDepth,0.,1.);
   float w=f*cone(d,lenY)+b*cone(d,lenX)+cylinder(d,lenY)*cylinder(d,lenX)*2.;
   sum+=textureLod(baseTex,Y,0.).rgb*w;total+=w;
  }
  c=sum/total;
 }
 if(showVectors==1){
  vec2 v=vX*resolution;float l=length(v);
  vec3 col=hue(atan(v.y,v.x)/6.2831853+.5)*min(1.,l/12.);
  c=mix(c*.35,col,min(1.,l/3.)*.85);
 }
 outColor=vec4(c,base.a);
}`;

/** Limited-range NV12 to RGB. H.264, HEVC and AV1 align each chroma sample with the left luma sample of its pair. */
const unpackFragment = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 outColor;
uniform sampler2D lumaTex,chromaTex;
uniform vec2 weights;
uniform float chromaWidth;
void main(){
 float y=(texture(lumaTex,uv).r*255.-16.)/219.;
 vec2 c=(texture(chromaTex,uv+vec2(.25/chromaWidth,0.)).rg*255.-128.)/224.;
 float kr=weights.x,kb=weights.y,kg=1.-kr-kb;
 float r=y+2.*(1.-kr)*c.y,b=y+2.*(1.-kb)*c.x;
 outColor=vec4(clamp(vec3(r,(y-kr*r-kb*b)/kg,b),0.,1.),1.);
}`;

/** RGB to limited-range NV12, four bytes per output pixel, first row at the top: luma rows, then interleaved chroma rows. */
const packFragment = `#version 300 es
precision highp float;
uniform sampler2D tex;
uniform vec2 weights;
uniform ivec2 size;
out vec4 outColor;
float luma(vec3 c){return dot(c,vec3(weights.x,1.-weights.x-weights.y,weights.y));}
float lumaAt(int x,int y){return (16.+219.*luma(texelFetch(tex,ivec2(min(x,size.x-1),size.y-1-y),0).rgb))/255.;}
vec2 chromaAt(int column,int row){
 vec2 px=1./vec2(size);
 float x=float(min(column,size.x/2-1)*2),y=1.-float(row*2+1)*px.y;
 vec3 c=(texture(tex,vec2(x*px.x,y)).rgb+texture(tex,vec2((x+1.)*px.x,y)).rgb)*.5;
 float l=luma(c);
 return (128.+224.*vec2((c.b-l)/(2.*(1.-weights.y)),(c.r-l)/(2.*(1.-weights.x))))/255.;
}
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);
 if(p.y<size.y)outColor=vec4(lumaAt(p.x*4,p.y),lumaAt(p.x*4+1,p.y),lumaAt(p.x*4+2,p.y),lumaAt(p.x*4+3,p.y));
 else outColor=vec4(chromaAt(p.x*2,p.y-size.y),chromaAt(p.x*2+1,p.y-size.y));
}`;

export type Matrix = 'bt601' | 'bt709' | 'bt2020';
/** Red and blue luma weights of each YUV matrix. */
const lumaWeights: Record<Matrix, [number, number]> = { bt601: [0.299, 0.114], bt709: [0.2126, 0.0722], bt2020: [0.2627, 0.0593] };
/** Decoded video frame: a luma plane followed by the interleaved chroma plane, both limited range. */
export interface Nv12Frame { nv12: Uint8Array; matrix: Matrix }
type Source = TexImageSource | Nv12Frame;
const isNv12 = (source: Source): source is Nv12Frame => 'nv12' in source;
/** Runs after the pending events and is not throttled in a hidden window, unlike timers. */
const nextTask = () => new Promise<void>((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
  channel.port2.postMessage(0);
});
/** Video frame timing: lets the renderer pair neighbouring frames for the motion blur. */
export interface FrameInfo { time: number; duration: number }
export type MotionState = 'off' | 'ready' | 'needs-previous';
interface Program { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation> }
interface Target { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number }
export interface RenderOptions {
  width?: number; height?: number; rotation?: number; compare?: boolean; bypass?: boolean; split?: number; seed?: number; crop?: [number, number];
  /** Timing of a video frame: required for the motion blur. */
  frame?: FrameInfo;
  /** A neighbouring frame (same size as the source), used when the previous rendered frame is not adjacent (paused preview, after a seek). */
  previous?: { source: Source; frame: FrameInfo };
  /** Preview only: draws the motion vectors in colour. */
  showVectors?: boolean;
  /** Video export: packs the result as NV12 with this matrix, to be read with `readFrame`, instead of drawing on the canvas. */
  pack?: Matrix;
}
interface MotionFrame { time: number; dims: string }

export class ColorRenderer {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  gl: WebGL2RenderingContext;
  settings: Settings = effectiveSettings({});
  private programs: Record<'grade' | 'prefilter' | 'down' | 'up' | 'streak' | 'composite', Program>;
  /** Motion blur programs, compiled on first use (thumbnails never need them). */
  private motionPrograms: Record<'luma' | 'flow' | 'lk' | 'median' | 'smooth' | 'max' | 'mblur', Program> | null = null;
  private motion: { slot: number; curr: MotionFrame | null; prev: MotionFrame | null; flowKey: string; field: Target | null } = { slot: 0, curr: null, prev: null, flowKey: '', field: null };
  /** After each render: whether the motion blur was applied, or needs a neighbouring frame (see RenderOptions.previous). */
  motionState: MotionState = 'off';
  /** NV12 conversion of the video export, compiled on first use. */
  private packPrograms: Record<'unpack' | 'pack', Program> | null = null;
  private planes: { luma: WebGLTexture; chroma: WebGLTexture; width: number; height: number } | null = null;
  private readBuffers: { buffer: WebGLBuffer; size: number }[] = [];
  private imageTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private lutSource: unknown = null;
  private targets = new Map<string, Target>();
  private vao: WebGLVertexArrayObject;
  lutUploads = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: false, antialias: false }) as WebGL2RenderingContext | null;
    if (!gl) throw Error('Votre carte graphique ne prend pas en charge WebGL 2. Mettez à jour son pilote.');
    this.gl = gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    this.vao = vao;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    this.programs = {
      grade: this.compile(gradeFragment), prefilter: this.compile(prefilterFragment), down: this.compile(downFragment),
      up: this.compile(upFragment), streak: this.compile(streakFragment), composite: this.compile(compositeFragment),
    };
    this.imageTex = this.texture2D();
    this.lutTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 1, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([0, 0, 0, 1]));
    const g = this.programs.grade;
    gl.useProgram(g.program);
    gl.uniform1i(g.uniforms.image, 0);
    gl.uniform1i(g.uniforms.lut, 1);
    this.update({});
  }

  get maxSize() { return Math.min(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE), this.gl.getParameter(this.gl.MAX_RENDERBUFFER_SIZE)) as number; }

  private compile(fragment: string): Program {
    const gl = this.gl;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) || 'Shader invalide.');
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(program, 0, 'position');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) || 'Programme invalide.');
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const uniforms: Record<string, WebGLUniformLocation> = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i)!;
      uniforms[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(program, info.name)!;
    }
    return { program, uniforms };
  }

  private texture2D() {
    const gl = this.gl, tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    return tex;
  }

  private target(name: string, width: number, height: number): Target {
    const gl = this.gl;
    width = Math.max(1, Math.round(width)); height = Math.max(1, Math.round(height));
    const existing = this.targets.get(name);
    if (existing && existing.width === width && existing.height === height) return existing;
    if (existing) { gl.deleteTexture(existing.texture); gl.deleteFramebuffer(existing.framebuffer); }
    const texture = this.texture2D();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const t = { texture, framebuffer, width, height };
    this.targets.set(name, t);
    return t;
  }

  private draw(program: Program, target: Target | null, inputs: Record<string, WebGLTexture>, set: (u: Record<string, WebGLUniformLocation>) => void) {
    const gl = this.gl;
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
    gl.viewport(0, 0, target ? target.width : this.canvas.width, target ? target.height : this.canvas.height);
    let unit = 2;
    for (const [name, texture] of Object.entries(inputs)) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(program.uniforms[name], unit);
      unit++;
    }
    set(program.uniforms);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  update(settings: Partial<Settings>, enabled: Partial<Enabled> = {}, imported: Lut | null = null) {
    this.settings = effectiveSettings(settings, enabled);
    const gl = this.gl, { program, uniforms: u } = this.programs.grade, s = this.settings;
    gl.useProgram(program);
    const values: Record<string, number> = {
      exposureFactor: 2 ** s.exposure, contrastFactor: 1 + s.contrast / 100, saturationFactor: 1 + s.saturation / 100, gammaFactor: 2 ** (-s.gamma / 100),
      temperature: s.temperature / 350, tint: s.tint / 400, fade: s.fade / 500, shadowLift: s.shadows / 220, highLift: s.highlights / 220, intensity: s.intensity / 100,
      brightness: s.brightness * 0.003, whiteLift: s.whites / 200, blackLift: s.blacks / 200, vibrance: s.vibrance / 100, hueShift: s.hueShift, dehaze: s.dehaze * 0.0035,
    };
    for (const [key, value] of Object.entries(values)) if (u[key]) gl.uniform1f(u[key], value);
    gl.uniform3fv(u.channelGains, [s.redGain, s.greenGain, s.blueGain].map((value) => 2 ** (value / 100)));
    gl.uniform1i(u.hslEnabled, s.hueShift !== 0 || Object.keys(s).some((key) => key.startsWith('hsl') && s[key] !== 0) ? 1 : 0);
    gl.uniform3fv(u.hslAdjust, hslBands.flatMap((band) => ['H', 'S', 'L'].map((suffix) => s['hsl' + band.id + suffix])));
    gl.uniform1i(u.curvesEnabled, Object.keys(s).some((key) => key.startsWith('curve') && s[key] !== 0) ? 1 : 0);
    for (const channel of curveChannels) gl.uniform3fv(u['curve' + channel], ['Low', 'Mid', 'High'].map((point) => s['curve' + channel + point]));
    for (const key of ['shadow', 'mid', 'high']) gl.uniform3fv(u[key + 'Color'], hueRGB(s[key + 'Hue']).map((v) => ((v - 0.5) * s[key + 'Amount']) / 220));
    const useLut = !!imported && enabled.lut !== false;
    gl.uniform1i(u.lutEnabled, useLut ? 1 : 0);
    gl.uniform1f(u.lutSize, imported?.size || 1);
    gl.uniform3fv(u.lutDomainMin, imported?.domainMin || [0, 0, 0]);
    gl.uniform3fv(u.lutDomainMax, imported?.domainMax || [1, 1, 1]);
    if (!imported || this.lutSource === imported.data) return;
    this.lutSource = imported.data; this.lutUploads++;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    // DOM-image uploads use flipped rows, but WebGL forbids that unpack state on 3D textures.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const data = new Float32Array(imported.size ** 3 * 4);
    for (let i = 0, j = 0; i < imported.data.length; i += 3, j += 4) { data[j] = imported.data[i] as number; data[j + 1] = imported.data[i + 1] as number; data[j + 2] = imported.data[i + 2] as number; data[j + 3] = 1; }
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, imported.size, imported.size, imported.size, 0, gl.RGBA, gl.FLOAT, data);
  }

  /** True when the current settings use an effect that needs the extra passes. */
  get usesOptics() {
    const s = this.settings;
    return s.diffusionAmount > 0 || s.flareAmount > 0 || s.hazeAmount > 0 || s.aberration !== 0 || s.distortion !== 0 || s.mblurAmount > 0;
  }

  /** Sends an image to the graphics card. `topDown`: its first row is at the top, unlike the images of the page. */
  private upload(source: Source, width: number, height: number): { texture: WebGLTexture; topDown: boolean } {
    if (isNv12(source)) return { texture: this.unpack(source, width, height), topDown: true };
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    return { texture: this.imageTex, topDown: false };
  }

  private packProgram() {
    if (!this.packPrograms) this.packPrograms = { unpack: this.compile(unpackFragment), pack: this.compile(packFragment) };
    return this.packPrograms;
  }

  /** Converts a decoded frame to RGB on the graphics card. */
  private unpack({ nv12, matrix }: Nv12Frame, width: number, height: number) {
    const gl = this.gl, { unpack } = this.packProgram(), cw = width / 2, ch = height / 2, pixels = width * height;
    if (!this.planes || this.planes.width !== width || this.planes.height !== height) {
      if (this.planes) { gl.deleteTexture(this.planes.luma); gl.deleteTexture(this.planes.chroma); }
      const luma = this.texture2D();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      const chroma = this.texture2D();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, cw, ch, 0, gl.RG, gl.UNSIGNED_BYTE, null);
      this.planes = { luma, chroma, width, height };
    }
    const { luma, chroma } = this.planes;
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, luma);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED, gl.UNSIGNED_BYTE, nv12);
    gl.bindTexture(gl.TEXTURE_2D, chroma);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cw, ch, gl.RG, gl.UNSIGNED_BYTE, nv12, pixels);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    const frame = this.target('decoded', width, height);
    this.draw(unpack, frame, { lumaTex: luma, chromaTex: chroma }, (u) => { gl.uniform2f(u.weights, ...lumaWeights[matrix]); gl.uniform1f(u.chromaWidth, cw); });
    return frame.texture;
  }

  /** Reads the frame packed by the last render without blocking: the copy completes while the next frames are drawn. */
  async readFrame(into?: Uint8Array): Promise<Uint8Array> {
    const gl = this.gl, packed = this.targets.get('packed');
    if (!packed) throw Error('Aucune image à lire.');
    const size = packed.width * packed.height * 4;
    const slot = this.readBuffers.pop() || { buffer: gl.createBuffer()!, size: 0 };
    gl.bindFramebuffer(gl.FRAMEBUFFER, packed.framebuffer);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buffer);
    if (slot.size !== size) { gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ); slot.size = size; }
    gl.readPixels(0, 0, packed.width, packed.height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    gl.flush();
    for (;;) {
      await nextTask();
      const status = gl.isContextLost() ? gl.WAIT_FAILED : gl.clientWaitSync(fence, 0, 0);
      if (status === gl.WAIT_FAILED) throw Error('La carte graphique a interrompu le rendu. Relancez l’export.');
      if (status !== gl.TIMEOUT_EXPIRED) break;
    }
    gl.deleteSync(fence);
    const data = into || new Uint8Array(size);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.readBuffers.push(slot);
    return data;
  }

  private motionProgram() {
    if (!this.motionPrograms) this.motionPrograms = {
      luma: this.compile(lumaFragment), flow: this.compile(flowFragment), lk: this.compile(lkFragment), median: this.compile(medianFragment), smooth: this.compile(smoothFragment), max: this.compile(maxFragment), mblur: this.compile(mblurFragment),
    };
    return this.motionPrograms;
  }

  /** Analysis pyramid (4 levels of luminance) of a graded frame, stored in slot 0 or 1. */
  private buildPyramid(from: Target, slot: number, lw: number, lh: number) {
    const gl = this.gl, mp = this.motionProgram();
    const l0 = this.target(`mv${slot}_0`, lw, lh);
    this.draw(mp.luma, l0, { tex: from.texture }, (u) => gl.uniform2f(u.footprint, 1 / lw, 1 / lh));
    let prev = l0;
    for (let level = 1; level < 4; level++) {
      const next = this.target(`mv${slot}_${level}`, Math.max(4, prev.width / 2), Math.max(4, prev.height / 2));
      const p = prev;
      this.draw(this.programs.down, next, { tex: p.texture }, (u) => gl.uniform2f(u.texel, 0.5 / p.width, 0.5 / p.height));
      prev = next;
    }
  }

  /** Motion blur (RSMB-like). Returns the blurred frame, or the input when no blur applies. */
  private motionBlur(base: Target, render: (target: Target, source: Source, width: number, height: number) => void, width: number, height: number, options: RenderOptions): Target {
    const s = this.settings, gl = this.gl, m = this.motion, amount = s.intensity / 100;
    if (!(s.mblurAmount > 0 && amount > 0 && options.frame)) { this.motionState = 'off'; return base; }
    const { frame } = options, dur = Math.max(1e-4, frame.duration);
    const long = Math.round(192 + (s.mblurPrecision / 100) * 448), w = base.width, h = base.height;
    const lw = w >= h ? long : Math.max(16, Math.round((long * w) / h)), lh = w >= h ? Math.max(16, Math.round((long * h) / w)) : long, dims = `${lw}x${lh}`;
    const adjacent = (a: MotionFrame | null, b: MotionFrame | null) => !!a && !!b && a.dims === b.dims && Math.abs(a.time - b.time) / dur >= 0.5 && Math.abs(a.time - b.time) / dur <= 4.5;
    const same = !!m.curr && m.curr.dims === dims && Math.abs(m.curr.time - frame.time) < dur * 0.4;
    if (!same) {
      if (m.curr && m.curr.dims === dims) { m.prev = m.curr; m.slot ^= 1; } else m.prev = null;
      this.buildPyramid(base, m.slot, lw, lh);
      m.curr = { time: frame.time, dims };
    }
    if (!adjacent(m.curr, m.prev) && options.previous) {
      const tmp = this.target('motionPrev', w, h);
      render(tmp, options.previous.source, width, height);
      this.buildPyramid(tmp, m.slot ^ 1, lw, lh);
      m.prev = { time: options.previous.frame.time, dims };
    }
    if (!adjacent(m.curr, m.prev)) { this.motionState = 'needs-previous'; return base; }
    const mp = this.motionProgram(), curr = m.slot, prev = m.slot ^ 1;
    const radius = 2 + Math.round((s.mblurMaxDisplacement / 100) * 6), range = 0.5;
    const flowKey = `${m.curr!.time}|${m.prev!.time}|${dims}|${s.mblurMaxDisplacement}|${s.mblurSmoothness}|${s.mblurPrecision}`;
    if (flowKey !== m.flowKey) {
      let coarse: Target | null = null;
      for (let level = 3; level >= 0; level--) {
        const c = this.targets.get(`mv${curr}_${level}`)!, p = this.targets.get(`mv${prev}_${level}`)!;
        const out = this.target(`flow${level}`, c.width, c.height), from = coarse;
        if (!from) {
          // Coarsest level: exhaustive block search, so large motions are caught.
          this.draw(mp.flow, out, { currTex: c.texture, prevTex: p.texture, coarseTex: c.texture }, (u) => {
            gl.uniform1i(u.useCoarse, 0); gl.uniform1i(u.radius, radius); gl.uniform1f(u.range, range);
          });
        } else {
          this.draw(mp.lk, out, { currTex: c.texture, prevTex: p.texture, coarseTex: from.texture }, (u) => {
            gl.uniform1i(u.iterations, 3 + Math.round((s.mblurPrecision / 100) * 5)); gl.uniform1f(u.lambda, 2e-5);
            gl.uniform1f(u.maxLen, (radius * 8 + 7) / long); gl.uniform1f(u.range, range);
          });
        }
        const med = this.target(`flowMed${level}`, c.width, c.height);
        this.draw(mp.median, med, { flowTex: out.texture }, (u) => gl.uniform1f(u.range, range));
        coarse = med;
      }
      const passes = 1 + Math.round((s.mblurSmoothness / 100) * 3), luma = this.targets.get(`mv${curr}_0`)!;
      let a = coarse!;
      for (let i = 0; i < passes; i++) {
        const b = this.target(i % 2 ? 'flowSmoothB' : 'flowSmoothA', lw, lh), src = a;
        this.draw(mp.smooth, b, { flowTex: src.texture, lumaTex: luma.texture }, (u) => {
          gl.uniform1i(u.stepSize, 1 << i); gl.uniform1f(u.similarity, 0.002 + (s.mblurSmoothness / 100) ** 2 * 0.05); gl.uniform1f(u.range, range);
        });
        a = b;
      }
      m.field = a;
      m.flowKey = flowKey;
    }
    const gap = Math.abs(m.curr!.time - m.prev!.time) / dur;
    const vecScale = ((s.mblurAmount / 100) * amount) / gap, maxLen = (radius * 8 + 7) / long;
    const field = m.field!;
    const maxT = this.target('flowMax', lw, lh);
    const stride = Math.max(1, Math.ceil((maxLen * long * vecScale * 0.5) / 4));
    this.draw(mp.max, maxT, { flowTex: field.texture }, (u) => { gl.uniform1i(u.stepSize, stride); gl.uniform1f(u.range, range); });
    const out = this.target('motionOut', w, h);
    this.draw(mp.mblur, out, { baseTex: base.texture, flowTex: field.texture, maxTex: maxT.texture }, (u) => {
      gl.uniform2f(u.resolution, w, h); gl.uniform1f(u.vecScale, vecScale); gl.uniform1f(u.range, range);
      gl.uniform1f(u.softDepth, 2 + (1 - s.mblurSeparation / 100) ** 2 * 400);
      gl.uniform1f(u.threshold, ((s.mblurThreshold / 100) * 3) / long); gl.uniform1f(u.maxLen, maxLen);
      gl.uniform1i(u.samples, Math.round(6 + (s.mblurQuality / 100) * 42));
      gl.uniform1f(u.split, options.split ?? 0.5); gl.uniform1f(u.seed, options.seed || 1);
      gl.uniform1i(u.compare, options.compare ? 1 : 0); gl.uniform1i(u.bypass, options.bypass ? 1 : 0); gl.uniform1i(u.showVectors, options.showVectors ? 1 : 0);
    });
    this.motionState = 'ready';
    return out;
  }

  render(source: Source, width: number, height: number, options: RenderOptions = {}) {
    const gl = this.gl;
    const w = Math.max(1, Math.round(options.width || width)), h = Math.max(1, Math.round(options.height || height));
    if (!options.pack && (this.canvas.width !== w || this.canvas.height !== h)) { this.canvas.width = w; this.canvas.height = h; }
    const frameAspect = w / h;
    gl.disable(gl.BLEND);

    // 1. Grade
    const grade = (target: Target, src: Source, srcWidth: number, srcHeight: number) => {
      this.gradeInto(target, this.upload(src, srcWidth, srcHeight), srcWidth, srcHeight, options, frameAspect);
    };
    const base = this.target('base', w, h);
    grade(base, source, width, height);
    // Motion blur sits right after the grade: diffusion and flares derive from the blurred image, grain stays sharp.
    const graded = this.motionBlur(base, grade, width, height, options);
    const { pack } = options, output = pack ? this.target('rendered', w, h) : null;
    this.composeOptics(graded, output, width, height, w, h, options);
    if (!pack || !output) return;
    const program = this.packProgram().pack, packed = this.target('packed', Math.ceil(w / 4), (h * 3) / 2);
    this.draw(program, packed, { tex: output.texture }, (u) => { gl.uniform2f(u.weights, ...lumaWeights[pack]); gl.uniform2i(u.size, w, h); });
  }

  private gradeInto(base: Target, image: { texture: WebGLTexture; topDown: boolean }, width: number, height: number, options: RenderOptions, frameAspect: number) {
    const gl = this.gl, s = this.settings, amount = s.intensity / 100;
    this.draw(this.programs.grade, base, {}, (u) => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, image.texture); gl.uniform1i(u.image, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.lutTex); gl.uniform1i(u.lut, 1);
      gl.uniform2f(u.resolution, width, height);
      gl.uniform1f(u.glow, Math.max(0, s.glow)); gl.uniform1f(u.sharpness, Math.max(0, s.sharpness));
      for (const key of ['clarity', 'denoise', 'glowRadius']) gl.uniform1f(u[key], s[key]);
      gl.uniform1f(u.textureAmount, s.texture);
      gl.uniform1i(u.flipHorizontal, s.flipHorizontal >= 0.5 ? 1 : 0); gl.uniform1i(u.flipVertical, s.flipVertical >= 0.5 ? 1 : 0);
      gl.uniform1f(u.intensity, amount);
      gl.uniform1f(u.split, options.split ?? 0.5);
      gl.uniform1i(u.compare, options.compare ? 1 : 0); gl.uniform1i(u.bypass, options.bypass ? 1 : 0);
      gl.uniform1i(u.flipY, image.topDown ? 1 : 0); gl.uniform1i(u.rotation, options.rotation || 0);
      gl.uniform2f(u.crop, ...(options.crop || [1, 1]));
      gl.uniform1f(u.distortion, (s.distortion / 100) * 0.45 * amount);
      gl.uniform1f(u.aberration, (s.aberration / 100) * 0.012 * amount);
      gl.uniform1f(u.frameAspect, frameAspect);
    });
  }

  private composeOptics(base: Target, output: Target | null, width: number, height: number, w: number, h: number, options: RenderOptions) {
    const gl = this.gl, s = this.settings, amount = s.intensity / 100, frameAspect = w / h;
    // 2. Optical diffusion pyramid
    const diffusion = s.diffusionAmount > 0 && amount > 0;
    let bloom: Target | null = null;
    if (diffusion) {
      const levels = 2 + Math.round((s.diffusionSize / 100) * 5);
      const chain: Target[] = [this.target('bloom0', w / 2, h / 2)];
      const threshold = 0.25 + (s.diffusionThreshold / 100) * 0.7;
      this.draw(this.programs.prefilter, chain[0], { tex: base.texture }, (u) => {
        gl.uniform2f(u.texel, 1 / w, 1 / h); gl.uniform1f(u.threshold, threshold); gl.uniform1f(u.knee, 0.25); gl.uniform1i(u.desaturate, 0);
      });
      for (let i = 1; i < levels; i++) {
        const prev = chain[i - 1];
        if (prev.width < 6 || prev.height < 6) break;
        const next = this.target('bloom' + i, prev.width / 2, prev.height / 2);
        this.draw(this.programs.down, next, { tex: prev.texture }, (u) => gl.uniform2f(u.texel, 0.5 / prev.width, 0.5 / prev.height));
        chain.push(next);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      gl.blendColor(0, 0, 0, 0.62);
      for (let i = chain.length - 1; i > 0; i--) {
        const from = chain[i], to = chain[i - 1];
        this.draw(this.programs.up, to, { tex: from.texture }, (u) => gl.uniform2f(u.texel, 0.5 / from.width, 0.5 / from.height));
      }
      gl.disable(gl.BLEND);
      bloom = chain[0];
    }

    // 3. Anamorphic streaks
    const flare = s.flareAmount > 0 && amount > 0;
    let streak: Target | null = null;
    if (flare) {
      const sw = Math.max(8, w / 6), sh = Math.max(4, h / 4);
      let a = this.target('streakA', sw, sh), b = this.target('streakB', sw, sh);
      this.draw(this.programs.prefilter, a, { tex: base.texture }, (u) => {
        gl.uniform2f(u.texel, 1 / w, 1 / h); gl.uniform1f(u.threshold, 0.6 + (s.flareThreshold / 100) * 0.38); gl.uniform1f(u.knee, 0.1); gl.uniform1i(u.desaturate, 1);
      });
      const passes = s.flareLength > 66 ? 4 : s.flareLength > 25 ? 3 : 2, falloff = 0.55 - (s.flareLength / 100) * 0.4;
      for (let i = 0; i < passes; i++) {
        const source = a;
        this.draw(this.programs.streak, b, { tex: source.texture }, (u) => {
          gl.uniform2f(u.texel, 1 / sw, 1 / sh); gl.uniform1f(u.stepSize, 3 ** i); gl.uniform1f(u.falloff, falloff);
        });
        [a, b] = [b, a];
      }
      streak = a;
    }

    // 4. Composite
    const hue = (value: number, keep: number) => hueRGB(value).map((v) => keep + v * (1 - keep));
    this.draw(this.programs.composite, output, { baseTex: base.texture, bloomTex: (bloom || base).texture, streakTex: (streak || base).texture }, (u) => {
      gl.uniform2f(u.resolution, width, height);
      gl.uniform1f(u.intensity, amount); gl.uniform1f(u.split, options.split ?? 0.5); gl.uniform1f(u.seed, options.seed || 1); gl.uniform1f(u.frameAspect, frameAspect);
      gl.uniform1i(u.compare, options.compare ? 1 : 0); gl.uniform1i(u.bypass, options.bypass ? 1 : 0);
      gl.uniform1i(u.bloomOn, bloom ? 1 : 0); gl.uniform1i(u.streakOn, streak ? 1 : 0);
      for (const key of ['vignetteMidpoint', 'vignetteSoftness', 'vignetteRoundness', 'grainSize', 'grainColor']) gl.uniform1f(u[key], s[key]);
      gl.uniform1f(u.vignette, Math.max(0, s.vignette)); gl.uniform1f(u.grain, Math.max(0, s.grain));
      gl.uniform1f(u.diffusionAmount, (s.diffusionAmount / 100) * amount);
      gl.uniform1f(u.flareAmount, (s.flareAmount / 100) * amount);
      gl.uniform3fv(u.flareColor, hue(s.flareHue, 0.25));
      gl.uniform1f(u.hazeAmount, (s.hazeAmount / 100) * amount);
      gl.uniform1f(u.hazeSize, 0.15 + (s.hazeSize / 100) * 1.1);
      gl.uniform2f(u.hazePos, s.hazeX / 100 * 1.4 - 0.2, 1 - (s.hazeY / 100 * 1.4 - 0.2));
      gl.uniform3fv(u.hazeColor, hue(s.hazeHue, 0.35));
    });
  }

  readPixelsTopDown() {
    const { gl, canvas } = this, data = new Uint8Array(canvas.width * canvas.height * 4), output = new Uint8Array(data.length), row = canvas.width * 4;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    for (let y = 0; y < canvas.height; y++) output.set(data.subarray(y * row, (y + 1) * row), (canvas.height - 1 - y) * row);
    return output;
  }

  dispose() {
    const gl = this.gl;
    for (const t of this.targets.values()) { gl.deleteTexture(t.texture); gl.deleteFramebuffer(t.framebuffer); }
    this.targets.clear();
    if (this.planes) { gl.deleteTexture(this.planes.luma); gl.deleteTexture(this.planes.chroma); }
    for (const { buffer } of this.readBuffers) gl.deleteBuffer(buffer);
    gl.deleteTexture(this.imageTex); gl.deleteTexture(this.lutTex);
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
