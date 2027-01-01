import { CHAMBER_Z, DOOR, GROUND, HALL_HALF } from "./hall";

/** A number the shader reads as a float. */
const f = (value: number) => value.toFixed(3);

/**
 * One vertex shader places every point: the floor, the wall behind it, the
 * shrine in its hall, and the body of light. `a.w` says which (see
 * `points.ts`). `B` is the calm field: low near text and cards.
 */
export const VERTEX = `#version 300 es
precision highp float;
in vec4 a;
uniform vec2 S;
uniform float T,D,P,E,PR,Q,A,Z,W,G,YW,BT,MK,SY,DM,FD,EF,MB;
uniform vec4 C,M,OC,WR,WS;
uniform sampler2D B,B0;
uniform vec2 BO,BO0;
uniform vec4 U[4];
uniform vec3 K[4];
uniform vec3 lo,mi,hi,LK;
uniform vec2 X;
out vec4 c;
float h(float x){return fract(sin(x*127.1)*43758.5453);}
// The wall of the door hides what stands behind it, but for the opening.
bool walled(vec3 o){
  vec3 m=vec3(-Z*sin(YW),M.w,Z*cos(YW));
  if(m.z<=${f(DOOR.z)}||o.z>=${f(DOOR.z - 0.42)})return false;
  vec3 h=m+(o-m)*((m.z-${f(DOOR.z)})/(m.z-o.z));
  return abs(h.x)>${f(DOOR.half)}||h.y>${f(DOOR.top)};
}
float ring(float r){float s=0.;for(int i=0;i<4;i++){float e=(r-WR[i])/(.16+WR[i]*.06);s+=WS[i]*exp(-e*e);}return s;}
void main(){
  vec2 p;float z=1.,sz=1.,b=0.,wall=0.,tn=0.,wv=0.,ds=0.,k=1.,dn=1.;
  gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;c=vec4(0.);
  if(a.w>=5.&&a.w<6.){
    // the body of light
    float s=a.w-5.,cs=cos(T*.5),sn=sin(T*.5);
    vec3 q=vec3(a.x*cs+a.z*sn,a.y,-a.x*sn+a.z*cs);
    float fc=clamp(.5+.5*q.z,0.,1.),pr=1.+.22*q.z;
    q*=1.+(.012+.03*EF)*sin(T*4.4+a.y*7.);
    p=OC.xy+vec2(q.x,-q.y)*OC.z*pr;
    float big=clamp(OC.z/90.,.45,3.);
    sz=(1.+1.5*fc+1.6*step(.93,h(s*77.)))*mix(.8,1.25,clamp(big-.45,0.,1.))*(1.+.5*step(1.6,big));
    float l=(.22+.9*fc)*OC.w*(.8+.2*sin(T*(2.+s*3.)+s*50.));
    vec3 col=mix(LK,vec3(1.),PR>.5?0.:.04+.45*step(.88,h(s*31.))*fc);
    if(PR>.5)col=LK*.62;
    float al=clamp(l,0.,1.);
    if(E>0.){col=mix(col,vec3(1.,.16,.22),E);p.x+=(h(floor(p.y/9.)+floor(T*24.))-.5)*60.*E;}
    gl_Position=vec4(p.x/S.x*2.-1.,1.-p.y/S.y*2.,0.,1.);gl_PointSize=max(1.,sz*P);c=vec4(col*al,PR>.5?al:al*.6);
    return;
  }
  if(a.w>2.5&&M.z>0.){
    // the shrine, its hall and the dust
    float kd=floor(a.w),l=a.w-kd,q=h(a.x*3.7+a.y*9.1+a.z*5.3);
    vec3 o=a.xyz;float g=1.;
    if(kd==6.){float t=fract(a.y+T*(.012+.02*l));o.y=-.815+t*3.4;o.x+=sin(T*.3+l*40.)*.15;l=.42*l*smoothstep(0.,.15,t)*(1.-smoothstep(.5,1.,t));g=A;}
    else if(kd==3.){g=smoothstep(0.,1.,clamp(A*1.9-q*.45-(o.y+.8)*.2,0.,1.));o=mix(vec3(o.x*(1.8+q*1.4),-.815,o.z*2.+q*3.),o,g);}
    else g=FD*smoothstep(0.,.6,BT*2.4-6.+o.z);
    if(walled(o))return;
    float cy=cos(YW),sy=sin(YW);
    o=vec3(o.x*cy+o.z*sy,o.y,-o.x*sy+o.z*cy);
    float d=Z-o.z;if(d<.05)return;
    float f=8./d;
    p=vec2(M.x+o.x*M.z*f,M.y+(M.w-o.y)*M.z*f);
    float r=length(vec3(o.x,o.y+.25,o.z));wv=ring(r);
    float sw=exp(-pow((o.y-SY)/.06,2.));
    sz=(1.5+3.*step(.86,q)*l+1.6*l)*min(f,5.)*clamp(M.z/130.,.6,1.25);
    if(kd==4.||kd==7.)sz=(1.+.9*l)*min(f,4.)*clamp(M.z/120.,.6,1.25);
    b=(.12+.82*l)*(.82+.18*sin(T*(.8+q*2.)+q*40.));
    if(kd==4.||kd==7.)b=(.06+1.3*l)*(.86+.14*sin(T*(.5+q)+q*40.));
    b=(b*(1.+sw*.9*(kd==3.?1.:.25)+wv*2.)+wv*.1)*g*smoothstep(.05,.7,d);
    b*=1.-.72*DM;
    tn=kd==6.?.35*exp(-r*r*.5):exp(-max(0.,r-.25)*(3.6-2.*EF))*(.45+.55*EF);
    if(kd==4.)tn=.3*exp(-r*.6);if(kd==7.)tn*=.8;
    tn*=1.-DM;sz=max(sz,kd==6.?1.5*f:1.);z=11.;ds=1.;
  }
  else if(a.w>1.5){
    // the far wall
    if(a.w>2.5||FD>.5)return;
    wall=1.;
    p=vec2(S.x*.5+a.x*S.x*.55,C.y-S.y*.16+a.y*S.y*.34);
    float r=floor(a.y*58.);float bd=h(floor(r/5.)*7.3);
    b=.20+.42*bd*h(r*3.7)+.10*sin(T*.3+r*.4)*bd;
    p.x+=T*(1.+3.*h(r))*(h(r*1.7)>.5?1.:-1.);p.x=mod(p.x+S.x*.05,S.x*1.1)-S.x*.05;
    z=11.;sz=1.3;
    b*=smoothstep(0.,.3,a.y)*(1.-smoothstep(.55,1.,a.y));
    b*=smoothstep(8.,11.,BT);
  }
  else{
    // the floor
    float v=fract(a.y-T*.006-G);
    float nz=mix(.8,.42,FD);z=mix(nz,9.5,v*(.55+.45*v));
    float u=a.x;
    p=vec2(C.x+C.z*(u+W*.16*sin(u*.9)*(z-3.)*.35)/z+W*C.z*.02*(z-1.)*(z-1.)*.35,C.y+C.w/z);
    p.y+=(sin(u*.62+T*.10)*.05+.045*sin(z*1.3+u*.3-T*.22))*C.w/z;
    sz=(a.w>.5?17.:12.)*(.22+a.z*a.z*.98)/z;if(FD>.5)sz=min(sz*clamp(M.z/130.,.6,1.25),9.);
    float tw=.78+.22*sin(T*(.25+h(a.z*91.)*.5)+a.z*40.);
    float rb=h(floor(a.x+.5)*3.71),gp=sin(z*2.3+rb*50.+T*.05)*.5+.5;
    b=(a.w>.5?(.48+.60*rb)*(.5+.5*gp):.36+.55*step(.965,h(a.z*7.7)))*tw*(.22+.78*pow(h(a.z*17.3),1.6));
    b*=smoothstep(9.5,5.,z)*.4+.6;b*=smoothstep(nz,nz+.7,z);
    if(M.z>0.&&FD>.5){
      // On the home the floor is the hall's, then the chamber's.
      float d=z*8./3.3;vec3 o=vec3((p.x-M.x)*d/(8.*M.z),${f(GROUND)},Z-d);
      if(abs(o.x)>${f(HALL_HALF)}||o.z<${f(CHAMBER_Z)}||walled(o))return;
    }
    if(M.z>0.){
      float zb=3.3*Z/8.,ld=(zb-z)/.41;
      p.x+=sin(YW)*ld*M.z*3.3/z;
      float r=length(vec2(u/1.85,ld));wv=ring(r)*(1.-W);
      b=b*(1.+wv*2.6)+wv*.12;b*=1.-.55*DM;
      float fz=8./Z;
      vec2 e=(p-vec2(M.x,M.y+(M.w+.85)*M.z*fz))/(M.z*fz);
      tn=exp(-e.x*e.x*(.8-.5*EF)-e.y*e.y*5.)*A*(.5+.4*EF)*(1.-DM);
      if(abs(e.x)<.74&&e.y<.02)b*=mix(1.,.3,A*(1.-smoothstep(1.2,2.5,fz)));
      float fr=(BT-z)/.5;
      b=b*smoothstep(0.,.6,BT-z)+exp(-fr*fr)*.8*step(BT,10.5)*h(a.z*9.);
    }
  }
  // keep away from what is read (smooth blend + live GPU scroll offset)
  float k1=textureLod(B,clamp((p+BO)/S,0.,1.),0.).r;
  float k0=textureLod(B0,clamp((p+BO0)/S,0.,1.),0.).r;
  k=mix(k0,k1,MB);
  k=mix(1.,smoothstep(.36,1.,k),MK);
  dn=ds>.5?1.02:pow(smoothstep(X.x,X.y,p.y/S.y),.8);dn*=k;
  float t=h(a.z*311.7+a.y*13.1);
  float vis=smoothstep(t-.12,t+.08,dn);
  bool off=vis<.01;
  vec3 col=mix(lo,mi,clamp(b*2.2,0.,1.));col=mix(col,hi,clamp((b-.42)*1.9,0.,1.));
  float al=clamp(b*1.25,0.,1.);
  col=mix(col,LK*(PR>.5?.75:.5+.75*b),clamp(tn*.85+wv*.55,0.,.92));al=min(1.,al*(1.+tn*.9));
  // the waves of real events
  if(ds<.5)for(int i=0;i<4;i++){
    vec4 w=U[i];if(w.w<=0.)continue;
    float f=z-w.y,on=(f<0.?1.-smoothstep(0.,.35,-f):pow(1.-smoothstep(0.,2.6,f),1.8))*(1.-smoothstep(w.z,w.z+.35,abs(a.x-w.x)))*w.w*(1.-wall)*(1.-.7*DM);
    col=mix(col,K[i]*(.55+.6*h(a.z*61.)),on*.88);al=min(1.,al+on*.55*(.15+b)*(a.w>.5?1.:.45));sz*=1.+on*.25;
  }
  if(E>0.){float bd=floor(p.y/9.);float g=step(.55,h(bd+floor(T*24.)))*E;p.x+=(h(bd*3.1)-.5)*90.*g;col=mix(col,vec3(1.,.16,.22),E*.8);}
  if(PR>.5)al*=.62;
  al*=D*vis;p=floor(p/Q)*Q;sz=max(1.,floor(sz+.5));
  if(off||al<.015)return;
  gl_Position=vec4(p.x/S.x*2.-1.,1.-p.y/S.y*2.,0.,1.);gl_PointSize=sz*P;c=vec4(col*al,al);
}`;

export const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 c;
out vec4 o;
void main(){o=c;}`;
