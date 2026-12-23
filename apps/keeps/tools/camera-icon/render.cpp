// Offline miniature for Frame Link. Run scripts/render-camera.sh from the repo root.
// Orthographic rays through a model in body half-width units. Y up, Z toward lens.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <dispatch/dispatch.h>
#include <vector>
using namespace std;
struct V {
    float x,y,z;
    V operator+(V b)const{return {x+b.x,y+b.y,z+b.z};}
    V operator-(V b)const{return {x-b.x,y-b.y,z-b.z};}
    V operator*(float k)const{return {x*k,y*k,z*k};}
};
float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
V unit(V a){return a*(1/sqrtf(dot(a,a)));}
float sq(float a){return a*a;}
float sat(float x){return clamp(x,0.f,1.f);}
float radius(float a,float b){return sqrtf(a*a+b*b);}
float roundEdge(float a,float b,float r){
    a+=r; b+=r;
    return min(max(a,b),0.f)+radius(max(a,0.f),max(b,0.f))-r;
}
float block(V p,float x,float y,float z,float r) {
    return roundEdge(roundEdge(abs(p.x)-x,abs(p.z)-z,r),abs(p.y)-y,r*.55f);
}
enum Surface {Silver, Trim, Leather, Grip, Metal, Black, Red, Dial, Rib, Glass, Lamp, LCD};
struct Hit {
    float d;
    Surface m;
    void add(float v,Surface s){if(v<d){d=v;m=s;}}
};
Hit scene(V p){
    Hit h={block(p,1,.49,.283,.115),Leather};
    h.add(block(p-V{0,-.482,0},.996,.05,.28,.10),Silver);
    h.add(block(p-V{0,.392,0},1.002,.112,.29,.11),Silver);
    h.add(block(p-V{0,.27,0},.998,.021,.287,.08),Trim);
    h.add(block(p-V{-.827,-.109,.267},.173,.372,.126,.115),Grip);
    V v=p-V{.058,.55,.028};
    float side = (abs(v.x)+.52f*v.y-.319f)*.887f;
    h.add(roundEdge(roundEdge(side,abs(v.z)-.303,.065),abs(v.y)-.146,.05),Silver);
    h.add(block(v-V{0,.165,-.075},.153,.023,.176,.018),Trim);
    h.add(block(v-V{0,.188,-.075},.106,.01,.16,.008),Metal);
    // The rear display, eyecup, thumb rest and controls. Seen from the back
    // the focus stick and two confirmation buttons are on the viewer's right.
    if(p.z<.02){
        h.add(block(p-V{.20,-.105,-.304},.733,.413,.055,.034),Metal);
        h.add(block(p-V{.20,-.105,-.355},.677,.365,.011,.009),LCD);
        h.add(block(p-V{.058,.493,-.33},.241,.157,.105,.065),Black);
        h.add(block(p-V{.058,.497,-.432},.179,.107,.013,.012),Metal);
        h.add(block(p-V{.058,.497,-.444},.137,.075,.007,.007),LCD);
        h.add(block(p-V{-.805,.196,-.284},.168,.14,.079,.063),Grip);
        h.add(block(p-V{-.545,.395,-.298},.12,.06,.035,.025),Metal);
        auto rear=[&](float x,float y,float r,float z){
            float dist=radius(p.x+x,p.y-y);
            h.add(roundEdge(dist-r,abs(p.z+z)-.025,.011),Black);
            h.add(roundEdge(dist-r*.8f,abs(p.z+z+.027f)-.016,.012),Trim);
            h.add(roundEdge(dist-r*.73f,abs(p.z+z+.032f)-.016,.010),Metal);
        };
        rear(-.79,.398,.078,.29); rear(-.55,.398,.078,.29);
        rear(.31,.398,.073,.29); rear(.795,.398,.073,.29);
        rear(.823,.195,.068,.36);
        rear(.735,.004,.089,.306);
        rear(.735,-.194,.081,.292);
        rear(.735,-.396,.081,.292);
        h.add(roundEdge(radius(p.x+.735,p.y-.004)-.049,abs(p.z+.356)-.014,.009),Grip);
    }
    if(p.y>.39){
        auto dial=[&](float x,float z,float r,float height){
            float d=radius(p.x-x,p.z-z);
            h.add(roundEdge(d-r,abs(p.y-.502)-.025,.012),Black);
            h.add(roundEdge(d-r,abs(p.y-.528-height*.5f)-height*.5f,.012),Dial);
            h.add(roundEdge(d-r*.77f,abs(p.y-.528-height)-.004,.003),Trim);
            h.add(roundEdge(d-r*.72f,abs(p.y-.532-height)-.005,.004),Silver);
        };
        dial(-.82,-.102,.148,.103);
        dial(-.443,-.056,.166,.103);
        dial(.696,-.035,.216,.104);
        float shutter=radius(p.x+.651,p.z-.155);
        h.add(roundEdge(shutter-.116,abs(p.y-.531)-.045,.018),Trim);
        h.add(roundEdge(shutter-.094,abs(p.y-.586)-.047,.031),Red);
    }
    if(abs(p.x)>.8){
        float lug=radius(p.z+.023,p.y-.222);
        h.add(roundEdge(lug-.066,abs(abs(p.x)-1.018f)-.059,.019),Trim);
        h.add(roundEdge(lug-.039,abs(abs(p.x)-1.076f)-.009,.007),Metal);
    }
    auto button=[&](float x,float y,float r,Surface m){
        float d=radius(p.x-x,p.y-y);
        h.add(roundEdge(d-r,abs(p.z-.289)-.022,.009),Trim);
        h.add(roundEdge(d-r*.81f,abs(p.z-.307)-.013,.009),m);
    };
    button(-.50,.381,.069,Lamp);
    button(.777,-.322,.095,Metal);
    h.add(block(p-V{.742,-.35,.326},.066,.023,.021,.016),Trim);
    button(-.533,-.292,.054,Black);
    h.add(block(p-V{-.786,.394,.292},.124,.053,.023,.018),Metal);
    // Stacked rings make a short prime lens. Smaller cylinders extend forward.
    float d=radius(p.x-.055,p.y+.066);
    auto ring=[&](float r,float z, float bevel,Surface m){
        h.add(roundEdge(d-r,abs(p.z-(z+.25f)*.5f)-(z-.25f)*.5f,bevel),m);
    };
    ring(.549,.356,.020,Trim);
    ring(.529,.394,.009,Black);
    ring(.522,.434,.009,Silver);
    ring(.517,.535,.015,Metal);
    ring(.508,.561,.008,Black);
    ring(.514,.738,.016,Rib);
    ring(.504,.779,.012,Metal);
    ring(.497,.830,.011,Trim);
    ring(.480,.863,.014,Black);
    ring(.449,.875,.006,Metal);
    ring(.402,.884,.006,Black);
    ring(.364,.890,.005,Trim);
    ring(.345,.898,.005,Black);
    ring(.328,.904,.004,Glass);
    h.add(roundEdge(radius(p.x-.584,p.y-.101)-.026,abs(p.z-.36)-.011,.006),Red);
    return h;
}
V normal(V p){
    constexpr float e=.00014;
    V a={e,0,0},b={0,e,0},c={0,0,e};
    return unit({scene(p+a).d-scene(p-a).d,scene(p+b).d-scene(p-b).d,scene(p+c).d-scene(p-c).d});
}
float gaussian(float x,float width){return expf(-sq(x/width));}
V lens(V p) {
    float x=(p.x-.055)/.328,y=(p.y+.066)/.328,r=radius(x,y);
    // Smoked glass with faint green coating and two softbox reflections.
    V c={.028,.037,.039};
    c=c+V{.12,.17,.16}*(gaussian(r-.73,.23)*(.64-.4*x));
    c=c+V{.14,.23,.20}*(gaussian(r-.83,.098)*sat(-y+.2*x));
    c=c+V{.18,.15,.10}*(gaussian(r-.62,.1)*sat(x+.26*y));
    c=c+V{.24,.28,.27}*(gaussian(r-.396,.02)*sat(.6f-y));
    c=c+V{.07,.11,.10}*gaussian(radius(x-.14,y+.18),.14);
    c=c+V{.43,.49,.48}*gaussian(radius(x+.41,y-.43),.26);
    c=c+V{.81,.85,.83}*gaussian(radius(x+.38,y-.44),.119);
    c=c+V{.92,.95,.92}*gaussian(radius(x+.08,y-.57),.069);
    c=c+V{.42,.48,.45}*(gaussian(radius(x-.21,y+.19)-.67,.027)*sat(x-y));
    return c;
}
// Tiny recessed model lettering on the front shoulder.
bool engraving(V p){
    if (p.z<.28 || p.x<.525 || p.y<.36 || p.y>=.43) return false;
    static const unsigned glyphs[][7]={
        {17,17,10,4,10,17,17},{0,0,0,15,0,0,0},{31,4,4,4,4,4,4},
        {30,1,1,14,1,1,30},{14,17,17,17,17,17,14},{0,0,0,0,0,0,0},
        {21,21,21,21,21,21,21}};
    int x=(p.x-.525f)*116, y=(.43f-p.y)*100;
    return x<42 && y<7 && x%6<5 && (glyphs[x/6][y] & (16>>(x%6)));
}
V light(V p,V eye, Surface m){
    V n=normal(p);
    if(m==Glass && p.z>.901) return lens(p);
    if(m==Silver && engraving(p)) return {.1,.12,.15};
    if(m==Silver && p.y>.615 && n.y>.99){
        float x=p.x<-.63?-.82:p.x<0?-.443:.696;
        float z=p.x<-.63?-.102:p.x<0?-.056:-.035;
        float r=radius(p.x-x,p.z-z)/(x<-.63?.148:x<0?.166:.216);
        if (r>.38 && r<.70 && cosf(atan2f(p.z-z,p.x-x)*16)>.8)
            return {.23,.26,.31};
    }
    float ao=1;
    for(float t:{.014f,.043f,.106f,.227f,.43f})
        ao-=.19f*sat(1-scene(p+n*t).d/t);
    V key=unit({-.62f*eye.z+.59f*eye.x,1,.59f*eye.z+.62f*eye.x});
    if(m==LCD)return V{.036,.062,.116}+V{.065,.102,.159}*sat(.54+p.x*.41f+p.y);
    float shadow=1;
    for(float t=.007f;t<1.6f;){
        float d=scene(p+n*.002+key*t).d;
        shadow=min(shadow,2.1f*d/t);
        if(shadow<.012f) break;
        t+=max(.008f,d);
    }
    float gloss=.09, rim=.11;
    V base={.176,.19,.23};
    switch(m){
    case Silver: case Dial: base={.78,.805,.85};gloss=.46;rim=.31;break;
    case Trim: base={.41,.44,.50};gloss=.49;rim=.29;break;
    case Leather: case Grip: {
        float a=atan2f(n.x,n.z);
        float grain=sinf((p.x+a*.031)*432+p.y*220)*cosf(p.y*257-p.z*123);
        base=V{.155,.165,.19}*(1+grain*.105f+(m==Grip?.11:0));
        break;
    }
    case Metal: case Rib: base={.152,.163,.19};gloss=.25;rim=.16;break;
    case Red: base={1,.18,.075};gloss=.35;break;
    case Lamp: base={.06,.096,.107};gloss=.63;break;
    default: base={.052,.062,.085};gloss=.12;break;
    }
    if(m==Rib && p.z<.736) {
        float wave=cosf(atan2f(p.y+.066,p.x-.055)*116);
        base=base*(1+wave*.34);gloss*=1+wave*.70;
    }
    if(m==Dial && n.y<.8) {
        float x=p.x<-.63?-.82:p.x<0?-.443:.696;
        float z=p.x<-.63?-.102:p.x<0?-.056:-.035;
        base=base*(.83+.17*cosf(atan2f(p.z-z,p.x-x)*47));
    }
    if(m==Metal && p.y>.35 && p.z>.309 && p.x<-.64)base=base*(1+.36*sinf(p.x*370));
    if(m==Metal && p.y>.35 && p.z<-.311 && abs(p.x+.545)<.121)base=base*(1+.36*sinf(p.x*370));
    V reflect=n*(2*dot(n,eye))-eye;
    float spec=gaussian(reflect.x+.45,.37)*gaussian(reflect.y-.37,.70)
             +.92*gaussian(reflect.y-.79,.121)+.75*gaussian(reflect.x-.80,.098);
    float lit=.50+.13*n.y+.53*sat(dot(n,key))*(.24+.76*sat(shadow))+.17*sat(n.x*eye.z-n.z*eye.x);
    float edge=powf(1-sat(dot(n,eye)),3);
    return (base*lit+V{.93,.966,1}*(spec*gloss+rim*edge))*max(.25f,ao);
}
int main(int argc,char**argv){
    int w=argc>1?atoi(argv[1]):960, h=w*4/5;
    float yaw=argc>2?atof(argv[2])*M_PI/180:-.389;
    float front=(1+cosf(yaw))*.5f;
    float pitch=argc>2?.32f*front:.32f;
    float height=argc>2?.10f-.147f*front:-.047f;
    V eye={sinf(yaw)*cosf(pitch),sinf(pitch),cosf(yaw)*cosf(pitch)};
    V right={cosf(yaw),0,-sinf(yaw)};
    V up={-sinf(yaw)*sinf(pitch),cosf(pitch),-cosf(yaw)*sinf(pitch)};
    vector<unsigned char> data(w*h*4);
    auto pixels=data.data();
    dispatch_apply(h,dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^(size_t row){
        for(int x=0;x<w;x++){
            V p=eye*2.3+right*((x+.5f-w*.5f)*2.36f/w)+up*((h*.5f-row-.5f)*2.36f/w+height);
            float travel=0;
            for(int i=0;i<88;i++){
                Hit hit=scene(p);
                if(hit.d<.00009){
                    V c=light(p,eye,hit.m);
                    auto out=pixels+4*(row*w+x);
                    out[0]=sat(c.x)*255;out[1]=sat(c.y)*255;out[2]=sat(c.z)*255;out[3]=255;
                    break;
                }
                travel+=hit.d;
                if(travel>3.8f)break;
                p=p-eye*hit.d;
            }
        }
    });
    fwrite(pixels,1,data.size(),stdout);
}
