/* Moteur d’effets de LumiLooks 2.1.0 (rendu optique et flou de mouvement), extrait de l’application. Ne pas modifier à la main. */
(()=>{"use strict";var ye={exposure:0,contrast:0,highlights:0,shadows:0,saturation:0,temperature:0,tint:0,fade:0,gamma:0,shadowHue:220,shadowAmount:0,midHue:285,midAmount:0,highHue:40,highAmount:0,grain:0,vignette:0,glow:0,sharpness:0,intensity:100},be=[{id:`Red`,name:`Rouges`,hue:0,radius:40,color:`#df6b76`},{id:`Orange`,name:`Oranges`,hue:30,radius:30,color:`#d6a16c`},{id:`Yellow`,name:`Jaunes`,hue:60,radius:40,color:`#c4b96e`},{id:`Green`,name:`Verts`,hue:120,radius:60,color:`#76b68c`},{id:`Aqua`,name:`Turquoises`,hue:180,radius:60,color:`#6bb9b7`},{id:`Blue`,name:`Bleus`,hue:240,radius:40,color:`#729bd7`},{id:`Purple`,name:`Violets`,hue:270,radius:30,color:`#a986cf`},{id:`Magenta`,name:`Magentas`,hue:300,radius:40,color:`#cf83b5`}],xe=[`Master`,`Red`,`Green`,`Blue`];Object.assign(ye,{brightness:0,whites:0,blacks:0,vibrance:0,hueShift:0,dehaze:0,redGain:0,greenGain:0,blueGain:0,clarity:0,texture:0,denoise:0,vignetteMidpoint:50,vignetteSoftness:50,vignetteRoundness:50,glowRadius:50,grainSize:50,grainColor:0,flipHorizontal:0,flipVertical:0});var Se={hazeAmount:0,hazeSize:50,hazeX:78,hazeY:18,hazeHue:35,flareAmount:0,flareThreshold:70,flareLength:60,flareHue:210,aberration:0,distortion:0,diffusionAmount:0,diffusionSize:50,diffusionThreshold:55,mblurAmount:0,mblurQuality:50,mblurSmoothness:50,mblurPrecision:50,mblurMaxDisplacement:50,mblurThreshold:10,mblurSeparation:50};Object.assign(ye,Se);var Ce={hazeOn:[`hazeAmount`],flareOn:[`flareAmount`],aberrationOn:[`aberration`],distortionOn:[`distortion`],diffusionOn:[`diffusionAmount`],mblurOn:[`mblurAmount`],detailOn:[`sharpness`,`clarity`,`texture`,`denoise`],glowOn:[`glow`],vignetteOn:[`vignette`],grainOn:[`grain`]};for(let e of Object.keys(Ce))ye[e]=1;for(let e of be)for(let t of[`H`,`S`,`L`])ye[`hsl`+e.id+t]=0;for(let e of xe)for(let t of[`Low`,`Mid`,`High`])ye[`curve`+e+t]=0;var we={color:[`exposure`,`contrast`,`highlights`,`shadows`,`saturation`,`temperature`,`tint`,`fade`,`gamma`,`brightness`,`whites`,`blacks`,`vibrance`,`hueShift`,`dehaze`,`redGain`,`greenGain`,`blueGain`,...Object.keys(ye).filter(e=>e.startsWith(`hsl`)||e.startsWith(`curve`))],wheels:[`shadowHue`,`shadowAmount`,`midHue`,`midAmount`,`highHue`,`highAmount`],lens:[`glow`,`vignette`,`sharpness`,`clarity`,`texture`,`denoise`,`vignetteMidpoint`,`vignetteSoftness`,`vignetteRoundness`,`glowRadius`,`detailOn`,`glowOn`,`vignetteOn`],optics:[...Object.keys(Se),`hazeOn`,`flareOn`,`aberrationOn`,`distortionOn`,`diffusionOn`,`mblurOn`],film:[`grain`,`grainSize`,`grainColor`,`grainOn`],lut:[],crop:[`flipHorizontal`,`flipVertical`]},E=()=>({color:!0,wheels:!0,lens:!0,optics:!0,film:!0,lut:!0,crop:!0}),D=(e,t=0,n=1)=>Math.max(t,Math.min(n,e));function Te(e){return e===`exposure`?[-4,4]:e===`hueShift`?[-180,180]:/^hsl.*H$/.test(e)?[-45,45]:[`shadowHue`,`midHue`,`highHue`,`hazeHue`,`flareHue`].includes(e)?[0,360]:e.startsWith(`flip`)||e in Ce?[0,1]:e===`mblurAmount`?[0,200]:[`aberration`,`distortion`].includes(e)?[-100,100]:`intensity.grain.vignette.glow.sharpness.denoise.vignetteMidpoint.vignetteSoftness.vignetteRoundness.glowRadius.grainSize.grainColor.shadowAmount.midAmount.highAmount.hazeAmount.hazeSize.hazeX.hazeY.flareAmount.flareThreshold.flareLength.diffusionAmount.diffusionSize.diffusionThreshold.mblurQuality.mblurSmoothness.mblurPrecision.mblurMaxDisplacement.mblurThreshold.mblurSeparation`.split(`.`).includes(e)?[0,100]:[-100,100]}function Ee(e={}){let t={...ye};for(let n of Object.keys(t)){let r=e[n];typeof r==`number`&&Number.isFinite(r)&&(t[n]=D(r,...Te(n)))}return t.intensity=D(t.intensity,0,100),t}function De(e={}){let t=E();for(let n of Object.keys(t))typeof e[n]==`boolean`&&(t[n]=e[n]);return t}function Oe(e,t={}){let n=Ee(e);for(let[e,r]of Object.entries(we))if(t[e]===!1)for(let e of r)n[e]=ye[e];for(let[e,t]of Object.entries(Ce))if(n[e]<.5)for(let e of t)n[e]=ye[e];return n}function ke(e){let t=(e%360+360)%360/60,n=1-Math.abs(t%2-1);return t<1?[1,n,0]:t<2?[n,1,0]:t<3?[0,1,n]:t<4?[0,n,1]:t<5?[n,0,1]:[1,0,n]}var Sn=`#version 300 es
in vec2 position;
out vec2 uv;
void main(){ uv=position*.5+.5; gl_Position=vec4(position,0,1); }`,Cn=`#version 300 es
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
const vec2 bandInfo[8]=vec2[8](${be.map(e=>`vec2(`+e.hue.toFixed(1)+`,`+e.radius.toFixed(1)+`)`).join(`,`)});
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
}`,wn=`#version 300 es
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
}`,Tn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 texel;
void main(){
 vec3 sum=texture(tex,uv).rgb*4.;
 sum+=texture(tex,uv-texel).rgb+texture(tex,uv+texel).rgb+texture(tex,uv+vec2(texel.x,-texel.y)).rgb+texture(tex,uv-vec2(texel.x,-texel.y)).rgb;
 outColor=vec4(sum/8.,1.);
}`,En=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 texel;
void main(){
 vec2 h=texel;
 vec3 sum=texture(tex,uv+vec2(-h.x*2.,0.)).rgb+texture(tex,uv+vec2(-h.x,h.y)).rgb*2.+texture(tex,uv+vec2(0.,h.y*2.)).rgb+texture(tex,uv+vec2(h.x,h.y)).rgb*2.
   +texture(tex,uv+vec2(h.x*2.,0.)).rgb+texture(tex,uv+vec2(h.x,-h.y)).rgb*2.+texture(tex,uv+vec2(0.,-h.y*2.)).rgb+texture(tex,uv+vec2(-h.x,-h.y)).rgb*2.;
 outColor=vec4(sum/12.,1.);
}`,Dn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 texel;uniform float stepSize,falloff;
void main(){
 vec3 sum=vec3(0.);float total=0.;
 for(int i=-7;i<=7;i++){float w=exp(-abs(float(i))*falloff);sum+=texture(tex,uv+vec2(float(i)*stepSize*texel.x,0.)).rgb*w;total+=w;}
 outColor=vec4(sum/total*1.6,1.);
}`,On=`#version 300 es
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
}`,kn=`
uniform float range;
vec2 dec(vec4 c){vec4 b=floor(c*255.+.5);return((vec2(b.r*256.+b.g,b.b*256.+b.a)/65535.)*2.-1.)*range;}
vec4 enc(vec2 v){vec2 n=floor(clamp(v/range*.5+.5,0.,1.)*65535.+.5);vec2 hi=floor(n/256.);return vec4(hi.x,n.x-hi.x*256.,hi.y,n.y-hi.y*256.)/255.;}
vec2 flowAt(sampler2D t,vec2 p){
 ivec2 s=textureSize(t,0);vec2 q=p*vec2(s)-.5,f=fract(q);ivec2 i=ivec2(floor(q)),m=s-1;
 vec2 a=dec(texelFetch(t,clamp(i,ivec2(0),m),0)),b=dec(texelFetch(t,clamp(i+ivec2(1,0),ivec2(0),m),0));
 vec2 c=dec(texelFetch(t,clamp(i+ivec2(0,1),ivec2(0),m),0)),d=dec(texelFetch(t,clamp(i+ivec2(1,1),ivec2(0),m),0));
 return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}`,An=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;uniform sampler2D tex;uniform vec2 footprint;
void main(){
 float l=0.;
 for(int y=0;y<4;y++)for(int x=0;x<4;x++)l+=dot(textureLod(tex,uv+(vec2(float(x),float(y))/3.-.5)*footprint,0.).rgb,vec3(.2126,.7152,.0722));
 outColor=vec4(vec3(l/16.),1.);
}`,jn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D currTex,prevTex,coarseTex;uniform int useCoarse,radius;
${kn}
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
}`,Mn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D currTex,prevTex,coarseTex;uniform int iterations;uniform float lambda,maxLen;
${kn}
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
}`,Nn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D flowTex;
${kn}
void main(){
 ivec2 s=textureSize(flowTex,0),m=s-1,p=ivec2(gl_FragCoord.xy);
 vec2 v[9];int k=0;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){v[k]=dec(texelFetch(flowTex,clamp(p+ivec2(x,y),ivec2(0),m),0));k++;}
 float best=1e9;vec2 bv=v[4];
 for(int i=0;i<9;i++){float d=0.;for(int j=0;j<9;j++)d+=length(v[i]-v[j]);if(d<best){best=d;bv=v[i];}}
 outColor=enc(bv);
}`,Pn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D flowTex,lumaTex;uniform int stepSize;uniform float similarity;
${kn}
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
}`,Fn=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D flowTex;uniform int stepSize;
${kn}
void main(){
 ivec2 s=textureSize(flowTex,0),m=s-1,p=ivec2(gl_FragCoord.xy);
 vec2 best=vec2(0.);float len=-1.;
 for(int y=-4;y<=4;y++)for(int x=-4;x<=4;x++){vec2 v=dec(texelFetch(flowTex,clamp(p+ivec2(x,y)*stepSize,ivec2(0),m),0));float l=dot(v,v);if(l>len){len=l;best=v;}}
 outColor=enc(best);
}`,In=`#version 300 es
precision highp float;
in vec2 uv;out vec4 outColor;
uniform sampler2D baseTex,flowTex,maxTex;
uniform vec2 resolution;uniform float vecScale,softDepth,threshold,maxLen,split,seed;uniform int samples,compare,bypass,showVectors;
${kn}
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
}`,Ln=class{canvas;gl;settings=Oe({});programs;motionPrograms=null;motion={slot:0,curr:null,prev:null,flowKey:``,field:null};motionState=`off`;imageTex;lutTex;lutSource=null;targets=new Map;vao;lutUploads=0;constructor(e){this.canvas=e;let t=e.getContext(`webgl2`,{preserveDrawingBuffer:!0,alpha:!0,premultipliedAlpha:!1,antialias:!1});if(!t)throw Error(`Votre carte graphique ne prend pas en charge WebGL 2. Mettez à jour son pilote.`);this.gl=t;let n=t.createVertexArray();t.bindVertexArray(n),this.vao=n;let r=t.createBuffer();t.bindBuffer(t.ARRAY_BUFFER,r),t.bufferData(t.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),t.STATIC_DRAW),this.programs={grade:this.compile(Cn),prefilter:this.compile(wn),down:this.compile(Tn),up:this.compile(En),streak:this.compile(Dn),composite:this.compile(On)},this.imageTex=this.texture2D(),this.lutTex=t.createTexture(),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_3D,this.lutTex);for(let e of[t.TEXTURE_WRAP_S,t.TEXTURE_WRAP_T,t.TEXTURE_WRAP_R])t.texParameteri(t.TEXTURE_3D,e,t.CLAMP_TO_EDGE);for(let e of[t.TEXTURE_MIN_FILTER,t.TEXTURE_MAG_FILTER])t.texParameteri(t.TEXTURE_3D,e,t.LINEAR);t.texImage3D(t.TEXTURE_3D,0,t.RGBA16F,1,1,1,0,t.RGBA,t.FLOAT,new Float32Array([0,0,0,1]));let i=this.programs.grade;t.useProgram(i.program),t.uniform1i(i.uniforms.image,0),t.uniform1i(i.uniforms.lut,1),this.update({})}get maxSize(){return Math.min(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE),this.gl.getParameter(this.gl.MAX_RENDERBUFFER_SIZE))}compile(e){let t=this.gl,n=(e,n)=>{let r=t.createShader(e);if(t.shaderSource(r,n),t.compileShader(r),!t.getShaderParameter(r,t.COMPILE_STATUS))throw Error(t.getShaderInfoLog(r)||`Shader invalide.`);return r},r=t.createProgram();if(t.attachShader(r,n(t.VERTEX_SHADER,Sn)),t.attachShader(r,n(t.FRAGMENT_SHADER,e)),t.bindAttribLocation(r,0,`position`),t.linkProgram(r),!t.getProgramParameter(r,t.LINK_STATUS))throw Error(t.getProgramInfoLog(r)||`Programme invalide.`);t.enableVertexAttribArray(0),t.vertexAttribPointer(0,2,t.FLOAT,!1,0,0);let i={},a=t.getProgramParameter(r,t.ACTIVE_UNIFORMS);for(let e=0;e<a;e++){let n=t.getActiveUniform(r,e);i[n.name.replace(/\[0\]$/,``)]=t.getUniformLocation(r,n.name)}return{program:r,uniforms:i}}texture2D(){let e=this.gl,t=e.createTexture();e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,t);for(let t of[e.TEXTURE_WRAP_S,e.TEXTURE_WRAP_T])e.texParameteri(e.TEXTURE_2D,t,e.CLAMP_TO_EDGE);for(let t of[e.TEXTURE_MIN_FILTER,e.TEXTURE_MAG_FILTER])e.texParameteri(e.TEXTURE_2D,t,e.LINEAR);return t}target(e,t,n){let r=this.gl;t=Math.max(1,Math.round(t)),n=Math.max(1,Math.round(n));let i=this.targets.get(e);if(i&&i.width===t&&i.height===n)return i;i&&(r.deleteTexture(i.texture),r.deleteFramebuffer(i.framebuffer));let a=this.texture2D();r.pixelStorei(r.UNPACK_FLIP_Y_WEBGL,!1),r.texImage2D(r.TEXTURE_2D,0,r.RGBA8,t,n,0,r.RGBA,r.UNSIGNED_BYTE,null);let o=r.createFramebuffer();r.bindFramebuffer(r.FRAMEBUFFER,o),r.framebufferTexture2D(r.FRAMEBUFFER,r.COLOR_ATTACHMENT0,r.TEXTURE_2D,a,0);let s={texture:a,framebuffer:o,width:t,height:n};return this.targets.set(e,s),s}draw(e,t,n,r){let i=this.gl;i.useProgram(e.program),i.bindVertexArray(this.vao),i.bindFramebuffer(i.FRAMEBUFFER,t?t.framebuffer:null),i.viewport(0,0,t?t.width:this.canvas.width,t?t.height:this.canvas.height);let a=2;for(let[t,r]of Object.entries(n))i.activeTexture(i.TEXTURE0+a),i.bindTexture(i.TEXTURE_2D,r),i.uniform1i(e.uniforms[t],a),a++;r(e.uniforms),i.drawArrays(i.TRIANGLES,0,6)}update(e,t={},n=null){this.settings=Oe(e,t);let r=this.gl,{program:i,uniforms:a}=this.programs.grade,o=this.settings;r.useProgram(i);let s={exposureFactor:2**o.exposure,contrastFactor:1+o.contrast/100,saturationFactor:1+o.saturation/100,gammaFactor:2**(-o.gamma/100),temperature:o.temperature/350,tint:o.tint/400,fade:o.fade/500,shadowLift:o.shadows/220,highLift:o.highlights/220,intensity:o.intensity/100,brightness:o.brightness*.003,whiteLift:o.whites/200,blackLift:o.blacks/200,vibrance:o.vibrance/100,hueShift:o.hueShift,dehaze:o.dehaze*.0035};for(let[e,t]of Object.entries(s))a[e]&&r.uniform1f(a[e],t);r.uniform3fv(a.channelGains,[o.redGain,o.greenGain,o.blueGain].map(e=>2**(e/100))),r.uniform1i(a.hslEnabled,o.hueShift!==0||Object.keys(o).some(e=>e.startsWith(`hsl`)&&o[e]!==0)?1:0),r.uniform3fv(a.hslAdjust,be.flatMap(e=>[`H`,`S`,`L`].map(t=>o[`hsl`+e.id+t]))),r.uniform1i(a.curvesEnabled,+!!Object.keys(o).some(e=>e.startsWith(`curve`)&&o[e]!==0));for(let e of xe)r.uniform3fv(a[`curve`+e],[`Low`,`Mid`,`High`].map(t=>o[`curve`+e+t]));for(let e of[`shadow`,`mid`,`high`])r.uniform3fv(a[e+`Color`],ke(o[e+`Hue`]).map(t=>(t-.5)*o[e+`Amount`]/220));let c=!!n&&t.lut!==!1;if(r.uniform1i(a.lutEnabled,+!!c),r.uniform1f(a.lutSize,n?.size||1),r.uniform3fv(a.lutDomainMin,n?.domainMin||[0,0,0]),r.uniform3fv(a.lutDomainMax,n?.domainMax||[1,1,1]),!n||this.lutSource===n.data)return;this.lutSource=n.data,this.lutUploads++,r.activeTexture(r.TEXTURE1),r.bindTexture(r.TEXTURE_3D,this.lutTex),r.pixelStorei(r.UNPACK_FLIP_Y_WEBGL,!1),r.pixelStorei(r.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1);let l=new Float32Array(n.size**3*4);for(let e=0,t=0;e<n.data.length;e+=3,t+=4)l[t]=n.data[e],l[t+1]=n.data[e+1],l[t+2]=n.data[e+2],l[t+3]=1;r.texImage3D(r.TEXTURE_3D,0,r.RGBA16F,n.size,n.size,n.size,0,r.RGBA,r.FLOAT,l)}get usesOptics(){let e=this.settings;return e.diffusionAmount>0||e.flareAmount>0||e.hazeAmount>0||e.aberration!==0||e.distortion!==0||e.mblurAmount>0}upload(e,t,n){let r=this.gl;r.activeTexture(r.TEXTURE0),r.bindTexture(r.TEXTURE_2D,this.imageTex);let i=e instanceof Uint8Array;return r.pixelStorei(r.UNPACK_FLIP_Y_WEBGL,!i),i?r.texImage2D(r.TEXTURE_2D,0,r.RGBA,t,n,0,r.RGBA,r.UNSIGNED_BYTE,e):r.texImage2D(r.TEXTURE_2D,0,r.RGBA,r.RGBA,r.UNSIGNED_BYTE,e),r.pixelStorei(r.UNPACK_FLIP_Y_WEBGL,!1),i}motionProgram(){return this.motionPrograms||={luma:this.compile(An),flow:this.compile(jn),lk:this.compile(Mn),median:this.compile(Nn),smooth:this.compile(Pn),max:this.compile(Fn),mblur:this.compile(In)},this.motionPrograms}buildPyramid(e,t,n,r){let i=this.gl,a=this.motionProgram(),o=this.target(`mv${t}_0`,n,r);this.draw(a.luma,o,{tex:e.texture},e=>i.uniform2f(e.footprint,1/n,1/r));let s=o;for(let e=1;e<4;e++){let n=this.target(`mv${t}_${e}`,Math.max(4,s.width/2),Math.max(4,s.height/2)),r=s;this.draw(this.programs.down,n,{tex:r.texture},e=>i.uniform2f(e.texel,.5/r.width,.5/r.height)),s=n}}motionBlur(e,t,n,r,i){let a=this.settings,o=this.gl,s=this.motion,c=a.intensity/100;if(!(a.mblurAmount>0&&c>0&&i.frame))return this.motionState=`off`,e;let{frame:l}=i,u=Math.max(1e-4,l.duration),d=Math.round(192+a.mblurPrecision/100*448),f=e.width,p=e.height,m=f>=p?d:Math.max(16,Math.round(d*f/p)),h=f>=p?Math.max(16,Math.round(d*p/f)):d,g=`${m}x${h}`,_=(e,t)=>!!e&&!!t&&e.dims===t.dims&&Math.abs(e.time-t.time)/u>=.5&&Math.abs(e.time-t.time)/u<=4.5;if(s.curr&&s.curr.dims===g&&Math.abs(s.curr.time-l.time)<u*.4||(s.curr&&s.curr.dims===g?(s.prev=s.curr,s.slot^=1):s.prev=null,this.buildPyramid(e,s.slot,m,h),s.curr={time:l.time,dims:g}),!_(s.curr,s.prev)&&i.previous){let e=this.target(`motionPrev`,f,p);t(e,i.previous.source,n,r),this.buildPyramid(e,s.slot^1,m,h),s.prev={time:i.previous.frame.time,dims:g}}if(!_(s.curr,s.prev))return this.motionState=`needs-previous`,e;let v=this.motionProgram(),y=s.slot,b=s.slot^1,x=2+Math.round(a.mblurMaxDisplacement/100*6),S=.5,C=`${s.curr.time}|${s.prev.time}|${g}|${a.mblurMaxDisplacement}|${a.mblurSmoothness}|${a.mblurPrecision}`;if(C!==s.flowKey){let e=null;for(let t=3;t>=0;t--){let n=this.targets.get(`mv${y}_${t}`),r=this.targets.get(`mv${b}_${t}`),i=this.target(`flow${t}`,n.width,n.height),s=e;s?this.draw(v.lk,i,{currTex:n.texture,prevTex:r.texture,coarseTex:s.texture},e=>{o.uniform1i(e.iterations,3+Math.round(a.mblurPrecision/100*5)),o.uniform1f(e.lambda,2e-5),o.uniform1f(e.maxLen,(x*8+7)/d),o.uniform1f(e.range,S)}):this.draw(v.flow,i,{currTex:n.texture,prevTex:r.texture,coarseTex:n.texture},e=>{o.uniform1i(e.useCoarse,0),o.uniform1i(e.radius,x),o.uniform1f(e.range,S)});let c=this.target(`flowMed${t}`,n.width,n.height);this.draw(v.median,c,{flowTex:i.texture},e=>o.uniform1f(e.range,S)),e=c}let t=1+Math.round(a.mblurSmoothness/100*3),n=this.targets.get(`mv${y}_0`),r=e;for(let e=0;e<t;e++){let t=this.target(e%2?`flowSmoothB`:`flowSmoothA`,m,h),i=r;this.draw(v.smooth,t,{flowTex:i.texture,lumaTex:n.texture},t=>{o.uniform1i(t.stepSize,1<<e),o.uniform1f(t.similarity,.002+(a.mblurSmoothness/100)**2*.05),o.uniform1f(t.range,S)}),r=t}s.field=r,s.flowKey=C}let ee=Math.abs(s.curr.time-s.prev.time)/u,w=a.mblurAmount/100*c/ee,te=(x*8+7)/d,T=s.field,ne=this.target(`flowMax`,m,h),re=Math.max(1,Math.ceil(te*d*w*.5/4));this.draw(v.max,ne,{flowTex:T.texture},e=>{o.uniform1i(e.stepSize,re),o.uniform1f(e.range,S)});let ie=this.target(`motionOut`,f,p);return this.draw(v.mblur,ie,{baseTex:e.texture,flowTex:T.texture,maxTex:ne.texture},e=>{o.uniform2f(e.resolution,f,p),o.uniform1f(e.vecScale,w),o.uniform1f(e.range,S),o.uniform1f(e.softDepth,2+(1-a.mblurSeparation/100)**2*400),o.uniform1f(e.threshold,a.mblurThreshold/100*3/d),o.uniform1f(e.maxLen,te),o.uniform1i(e.samples,Math.round(6+a.mblurQuality/100*42)),o.uniform1f(e.split,i.split??.5),o.uniform1f(e.seed,i.seed||1),o.uniform1i(e.compare,+!!i.compare),o.uniform1i(e.bypass,+!!i.bypass),o.uniform1i(e.showVectors,+!!i.showVectors)}),this.motionState=`ready`,ie}render(e,t,n,r={}){let i=this.gl,a=Math.max(1,Math.round(r.width||t)),o=Math.max(1,Math.round(r.height||n));(this.canvas.width!==a||this.canvas.height!==o)&&(this.canvas.width=a,this.canvas.height=o);let s=a/o;i.disable(i.BLEND);let c=(e,t,n,i)=>{let a=this.upload(t,n,i);this.gradeInto(e,a,n,i,r,s)},l=this.target(`base`,a,o);c(l,e,t,n);let u=this.motionBlur(l,c,t,n,r);this.composeOptics(u,t,n,a,o,r)}gradeInto(e,t,n,r,i,a){let o=this.gl,s=this.settings,c=s.intensity/100;this.draw(this.programs.grade,e,{},e=>{o.activeTexture(o.TEXTURE0),o.bindTexture(o.TEXTURE_2D,this.imageTex),o.uniform1i(e.image,0),o.activeTexture(o.TEXTURE1),o.bindTexture(o.TEXTURE_3D,this.lutTex),o.uniform1i(e.lut,1),o.uniform2f(e.resolution,n,r),o.uniform1f(e.glow,Math.max(0,s.glow)),o.uniform1f(e.sharpness,Math.max(0,s.sharpness));for(let t of[`clarity`,`denoise`,`glowRadius`])o.uniform1f(e[t],s[t]);o.uniform1f(e.textureAmount,s.texture),o.uniform1i(e.flipHorizontal,+(s.flipHorizontal>=.5)),o.uniform1i(e.flipVertical,+(s.flipVertical>=.5)),o.uniform1f(e.intensity,c),o.uniform1f(e.split,i.split??.5),o.uniform1i(e.compare,+!!i.compare),o.uniform1i(e.bypass,+!!i.bypass),o.uniform1i(e.flipY,+!!t),o.uniform1i(e.rotation,i.rotation||0),o.uniform2f(e.crop,...i.crop||[1,1]),o.uniform1f(e.distortion,s.distortion/100*.45*c),o.uniform1f(e.aberration,s.aberration/100*.012*c),o.uniform1f(e.frameAspect,a)})}composeOptics(e,t,n,r,i,a){let o=this.gl,s=this.settings,c=s.intensity/100,l=r/i,u=s.diffusionAmount>0&&c>0,d=null;if(u){let t=2+Math.round(s.diffusionSize/100*5),n=[this.target(`bloom0`,r/2,i/2)],a=.25+s.diffusionThreshold/100*.7;this.draw(this.programs.prefilter,n[0],{tex:e.texture},e=>{o.uniform2f(e.texel,1/r,1/i),o.uniform1f(e.threshold,a),o.uniform1f(e.knee,.25),o.uniform1i(e.desaturate,0)});for(let e=1;e<t;e++){let t=n[e-1];if(t.width<6||t.height<6)break;let r=this.target(`bloom`+e,t.width/2,t.height/2);this.draw(this.programs.down,r,{tex:t.texture},e=>o.uniform2f(e.texel,.5/t.width,.5/t.height)),n.push(r)}o.enable(o.BLEND),o.blendFunc(o.CONSTANT_ALPHA,o.ONE_MINUS_CONSTANT_ALPHA),o.blendColor(0,0,0,.62);for(let e=n.length-1;e>0;e--){let t=n[e],r=n[e-1];this.draw(this.programs.up,r,{tex:t.texture},e=>o.uniform2f(e.texel,.5/t.width,.5/t.height))}o.disable(o.BLEND),d=n[0]}let f=s.flareAmount>0&&c>0,p=null;if(f){let t=Math.max(8,r/6),n=Math.max(4,i/4),a=this.target(`streakA`,t,n),c=this.target(`streakB`,t,n);this.draw(this.programs.prefilter,a,{tex:e.texture},e=>{o.uniform2f(e.texel,1/r,1/i),o.uniform1f(e.threshold,.6+s.flareThreshold/100*.38),o.uniform1f(e.knee,.1),o.uniform1i(e.desaturate,1)});let l=s.flareLength>66?4:s.flareLength>25?3:2,u=.55-s.flareLength/100*.4;for(let e=0;e<l;e++){let r=a;this.draw(this.programs.streak,c,{tex:r.texture},r=>{o.uniform2f(r.texel,1/t,1/n),o.uniform1f(r.stepSize,3**e),o.uniform1f(r.falloff,u)}),[a,c]=[c,a]}p=a}let m=(e,t)=>ke(e).map(e=>t+e*(1-t));this.draw(this.programs.composite,null,{baseTex:e.texture,bloomTex:(d||e).texture,streakTex:(p||e).texture},e=>{o.uniform2f(e.resolution,t,n),o.uniform1f(e.intensity,c),o.uniform1f(e.split,a.split??.5),o.uniform1f(e.seed,a.seed||1),o.uniform1f(e.frameAspect,l),o.uniform1i(e.compare,+!!a.compare),o.uniform1i(e.bypass,+!!a.bypass),o.uniform1i(e.bloomOn,+!!d),o.uniform1i(e.streakOn,+!!p);for(let t of[`vignetteMidpoint`,`vignetteSoftness`,`vignetteRoundness`,`grainSize`,`grainColor`])o.uniform1f(e[t],s[t]);o.uniform1f(e.vignette,Math.max(0,s.vignette)),o.uniform1f(e.grain,Math.max(0,s.grain)),o.uniform1f(e.diffusionAmount,s.diffusionAmount/100*c),o.uniform1f(e.flareAmount,s.flareAmount/100*c),o.uniform3fv(e.flareColor,m(s.flareHue,.25)),o.uniform1f(e.hazeAmount,s.hazeAmount/100*c),o.uniform1f(e.hazeSize,.15+s.hazeSize/100*1.1),o.uniform2f(e.hazePos,s.hazeX/100*1.4-.2,1-(s.hazeY/100*1.4-.2)),o.uniform3fv(e.hazeColor,m(s.hazeHue,.35))})}readPixelsTopDown(){let{gl:e,canvas:t}=this,n=new Uint8Array(t.width*t.height*4),r=new Uint8Array(n.length),i=t.width*4;e.bindFramebuffer(e.FRAMEBUFFER,null),e.readPixels(0,0,t.width,t.height,e.RGBA,e.UNSIGNED_BYTE,n);for(let e=0;e<t.height;e++)r.set(n.subarray(e*i,(e+1)*i),(t.height-1-e)*i);return r}dispose(){let e=this.gl;for(let t of this.targets.values())e.deleteTexture(t.texture),e.deleteFramebuffer(t.framebuffer);this.targets.clear(),e.deleteTexture(this.imageTex),e.deleteTexture(this.lutTex);for(let t of Object.values(this.programs))e.deleteProgram(t.program);e.getExtension(`WEBGL_lose_context`)?.loseContext()}};
/* Pour le site : compile les programmes en arrière-plan, sans figer la page. */
const ready=new WeakMap;class Optics extends Ln{compile(source){const program=ready.get(this.gl)?.get(source);if(!program)return super.compile(source);const gl=this.gl,uniforms={};if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program)||"Programme invalide.");gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){const u=gl.getActiveUniform(program,i);uniforms[u.name.replace(/\[0\]$/,"")]=gl.getUniformLocation(program,u.name)}return{program,uniforms}}}
async function create(canvas){const gl=canvas.getContext("webgl2",{preserveDrawingBuffer:false,alpha:false,antialias:false});if(!gl)throw Error("WebGL 2 absent");const status=gl.getExtension("KHR_parallel_shader_compile")?.COMPLETION_STATUS_KHR;if(status){const map=new Map;for(const source of[Cn,wn,Tn,En,Dn,On,An,jn,Mn,Nn,Pn,Fn,In]){const program=gl.createProgram();for(const[type,text]of[[gl.VERTEX_SHADER,Sn],[gl.FRAGMENT_SHADER,source]]){const shader=gl.createShader(type);gl.shaderSource(shader,text);gl.compileShader(shader);gl.attachShader(program,shader)}gl.bindAttribLocation(program,0,"position");gl.linkProgram(program);map.set(source,program)}const start=performance.now();while([...map.values()].some(p=>!gl.getProgramParameter(p,status))&&performance.now()-start<12000)await new Promise(r=>setTimeout(r,50));ready.set(gl,map)}const optics=new Optics(canvas);optics.motionProgram();return optics}
window.LumiOptics={create};})();
