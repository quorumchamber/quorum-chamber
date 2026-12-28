// A tiny mixture-of-experts writer, trained from nothing on public-domain fairy tales. One file, no libraries but Accelerate.
// The shape follows GLM-5.2 in small: experts behind a sigmoid router, a few awake per word, load kept even by a bias.
#include <Accelerate/Accelerate.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <time.h>
#define V 2048
#ifndef D
#define D 80
#endif
#define HD 4
#define DH (D/HD)
#ifndef L
#define L 3
#endif
#ifndef X
#define X 8
#endif
#define K 2
#ifndef H
#define H 224
#endif
#define T 64
#ifndef BT
#define BT 12
#endif
#define N (BT*T)
#ifndef NT
#define NT 2
#endif
typedef struct { float q[D*D],k[D*D],v[D*D],o[D*D],r[X*D],a[X][H*D],b[X][D*H]; } Layer;
typedef struct { float e[V*D]; Layer l[L]; float s; } Par;
#define NP (sizeof(Par)/sizeof(float))
static Par *P,*Pq; static float bias[L][X];
static int quant=0; static float pdrop=0.1f;
static uint64_t rs0=88172645463325252ull;
static inline uint64_t rn(uint64_t*s){*s^=*s<<13;*s^=*s>>7;*s^=*s<<17;return *s;}
static inline float ru(uint64_t*s){return (rn(s)>>40)*(1.f/16777216.f);}
static float gauss(uint64_t*s){float u=ru(s)+1e-7f,v=ru(s);return sqrtf(-2*logf(u))*cosf(6.2831853f*v);}
static void mm(int ta,int tb,int m,int n,int k,float al,const float*A,int la,const float*B,int lb,float be,float*C,int lc){
  cblas_sgemm(CblasRowMajor,ta?CblasTrans:CblasNoTrans,tb?CblasTrans:CblasNoTrans,m,n,k,al,A,la,B,lb,be,C,lc);}
typedef struct {
  Par g; uint64_t rs; int B; uint16_t in[N],tg[N];
  float x0[N*D],m0[N*D];
  struct { float n1[N*D],r1[N],q[N*D],k[N*D],v[N*D],z[N*D],o[N*D],p[HD][BT][T*T],d1[N*D],
           n2[N*D],r2[N],g[N*X],w[N*K],f[N*D],d2[N*D]; int s[N*K];
           int m[X],id[X][N]; int sl[X][N]; float in[X][N*D],a[X][N*H],out[X][N*D]; } c[L];
  float x[N*D],nf[N*D],rf[N],lg[N*V],dx[N*D],t1[N*D],t2[N*D],t3[N*D],dS[T*T],dq[N*D],dk[N*D],dv[N*D];
  double loss; int load[L][X];
} W;
static W *w[NT];
static void norm(int n,const float*x,float*y,float*r){for(int i=0;i<n;i++){float s=0;for(int j=0;j<D;j++)s+=x[i*D+j]*x[i*D+j];r[i]=sqrtf(s/D+1e-6f);float v=1/r[i];for(int j=0;j<D;j++)y[i*D+j]=x[i*D+j]*v;}}
static void dnorm(int n,const float*y,const float*r,const float*dy,float*dx){ // adds
  for(int i=0;i<n;i++){float s=0;for(int j=0;j<D;j++)s+=y[i*D+j]*dy[i*D+j];s/=D;float v=1/r[i];for(int j=0;j<D;j++)dx[i*D+j]+=(dy[i*D+j]-y[i*D+j]*s)*v;}}
static void mask(W*c,int n,float*m,int tr){ if(!tr||pdrop<=0){for(int i=0;i<n;i++)m[i]=1;return;} float k=1/(1-pdrop);for(int i=0;i<n;i++)m[i]=ru(&c->rs)<pdrop?0:k;}
static const float slope[8]={0.5f,0.125f,0.03125f,0.0078125f,0.5f,0.125f,0.03125f,0.0078125f};
static void fwd(W*c,const Par*p,int tr){
  int n=c->B*T;
  for(int i=0;i<n;i++)for(int j=0;j<D;j++)c->x0[i*D+j]=p->e[c->in[i]*D+j]*8;
  mask(c,n*D,c->m0,tr); for(int i=0;i<n*D;i++)c->x[i]=c->x0[i]*c->m0[i];
  for(int l=0;l<L;l++){ const Layer*y=&p->l[l];
    norm(n,c->x,c->c[l].n1,c->c[l].r1);
    mm(0,1,n,D,D,1,c->c[l].n1,D,y->q,D,0,c->c[l].q,D); mm(0,1,n,D,D,1,c->c[l].n1,D,y->k,D,0,c->c[l].k,D); mm(0,1,n,D,D,1,c->c[l].n1,D,y->v,D,0,c->c[l].v,D);
    for(int b=0;b<c->B;b++)for(int h=0;h<HD;h++){ float*S=c->c[l].p[h][b]; int o=b*T*D+h*DH;
      mm(0,1,T,T,DH,1/sqrtf(DH),c->c[l].q+o,D,c->c[l].k+o,D,0,S,T);
      for(int i=0;i<T;i++){float mx=-1e9f;for(int j=0;j<=i;j++){S[i*T+j]-=slope[h]*(i-j);if(S[i*T+j]>mx)mx=S[i*T+j];}float s=0;for(int j=0;j<=i;j++){S[i*T+j]=expf(S[i*T+j]-mx);s+=S[i*T+j];}s=1/s;for(int j=0;j<=i;j++)S[i*T+j]*=s;for(int j=i+1;j<T;j++)S[i*T+j]=0;}
      mm(0,0,T,DH,T,1,S,T,c->c[l].v+o,D,0,c->c[l].z+o,D); }
    mm(0,1,n,D,D,1,c->c[l].z,D,y->o,D,0,c->c[l].o,D); mask(c,n*D,c->c[l].d1,tr);
    for(int i=0;i<n*D;i++)c->x[i]+=c->c[l].o[i]*c->c[l].d1[i];
    norm(n,c->x,c->c[l].n2,c->c[l].r2);
    mm(0,1,n,X,D,1,c->c[l].n2,D,y->r,D,0,c->c[l].g,X); for(int e=0;e<X;e++)c->c[l].m[e]=0;
    for(int i=0;i<n;i++){ float*g=c->c[l].g+i*X; for(int e=0;e<X;e++)g[e]=1/(1+expf(-g[e]));
      int a=-1,b=-1; for(int e=0;e<X;e++){float s=g[e]+bias[l][e]; if(a<0||s>g[a]+bias[l][a]){b=a;a=e;}else if(b<0||s>g[b]+bias[l][b])b=e;}
      float s=1/(g[a]+g[b]+1e-6f); int se[2]={a,b}; for(int k=0;k<K;k++){int e=se[k];c->c[l].s[i*K+k]=e;c->c[l].w[i*K+k]=g[e]*s;int m=c->c[l].m[e]++;c->c[l].id[e][m]=i;c->c[l].sl[e][m]=k;memcpy(c->c[l].in[e]+m*D,c->c[l].n2+i*D,D*4);c->load[l][e]++;}}
    memset(c->c[l].f,0,n*D*4);
    for(int e=0;e<X;e++){int m=c->c[l].m[e]; if(!m)continue; float*a=c->c[l].a[e];
      mm(0,1,m,H,D,1,c->c[l].in[e],D,y->a[e],D,0,a,H); for(int i=0;i<m*H;i++)if(a[i]<0)a[i]=0;
      mm(0,1,m,D,H,1,a,H,y->b[e],H,0,c->c[l].out[e],D);
      for(int i=0;i<m;i++){int r=c->c[l].id[e][i];float u=c->c[l].w[r*K+c->c[l].sl[e][i]];float*f=c->c[l].f+r*D,*o=c->c[l].out[e]+i*D;for(int j=0;j<D;j++)f[j]+=u*o[j];}}
    mask(c,n*D,c->c[l].d2,tr); for(int i=0;i<n*D;i++)c->x[i]+=c->c[l].f[i]*c->c[l].d2[i];
  }
  norm(n,c->x,c->nf,c->rf); mm(0,1,n,V,D,p->s,c->nf,D,p->e,D,0,c->lg,V);
}
static double soft(W*c,int bw){ int n=c->B*T; double L0=0; for(int i=0;i<n;i++){float*g=c->lg+i*V,mx=g[0];vDSP_maxv(g,1,&mx,V);float nm=-mx;vDSP_vsadd(g,1,&nm,g,1,V);int v=V;vvexpf(g,g,&v);float s;vDSP_sve(g,1,&s,V);L0-=log(g[c->tg[i]]/s+1e-12);if(bw){float u=1/(s*n);vDSP_vsmul(g,1,&u,g,1,V);g[c->tg[i]]-=1.f/n;}} return L0/n; }
static void bwd(W*c,const Par*p){ int n=c->B*T; Par*G=&c->g; float*d=c->dx;
  mm(1,0,V,D,n,p->s,c->lg,V,c->nf,D,1,G->e,D); mm(0,0,n,D,V,1,c->lg,V,p->e,D,0,c->t1,D);
  for(int i=0;i<n*D;i++){G->s+=c->t1[i]*c->nf[i];c->t1[i]*=p->s;}
  memset(d,0,n*D*4); dnorm(n,c->nf,c->rf,c->t1,d);
  for(int l=L-1;l>=0;l--){ const Layer*y=&p->l[l]; Layer*g=&G->l[l]; float*dn=c->t2; memset(dn,0,n*D*4);
    float*df=c->t1; for(int i=0;i<n*D;i++)df[i]=d[i]*c->c[l].d2[i];
    static __thread float dw[N*K];
    for(int e=0;e<X;e++){int m=c->c[l].m[e]; if(!m)continue; static __thread float dO[N*D],dA[N*H],dI[N*D];
      for(int i=0;i<m;i++){int r=c->c[l].id[e][i],s=c->c[l].sl[e][i];float u=c->c[l].w[r*K+s],q=0;float*o=c->c[l].out[e]+i*D;for(int j=0;j<D;j++){dO[i*D+j]=u*df[r*D+j];q+=df[r*D+j]*o[j];}dw[r*K+s]=q;}
      mm(1,0,D,H,m,1,dO,D,c->c[l].a[e],H,1,g->b[e],H); mm(0,0,m,H,D,1,dO,D,y->b[e],H,0,dA,H);
      float*a=c->c[l].a[e]; for(int i=0;i<m*H;i++)if(a[i]<=0)dA[i]=0;
      mm(1,0,H,D,m,1,dA,H,c->c[l].in[e],D,1,g->a[e],D); mm(0,0,m,D,H,1,dA,H,y->a[e],D,0,dI,D);
      for(int i=0;i<m;i++){int r=c->c[l].id[e][i];for(int j=0;j<D;j++)dn[r*D+j]+=dI[i*D+j];}}
    for(int i=0;i<n;i++){int*s=c->c[l].s+i*K;float*q=c->c[l].g+i*X;float S=q[s[0]]+q[s[1]]+1e-6f;float t=(dw[i*K]*q[s[0]]+dw[i*K+1]*q[s[1]])/(S*S);
      for(int k=0;k<K;k++){float z=(dw[i*K+k]/S-t)*q[s[k]]*(1-q[s[k]]);for(int j=0;j<D;j++){g->r[s[k]*D+j]+=z*c->c[l].n2[i*D+j];dn[i*D+j]+=z*y->r[s[k]*D+j];}}}
    dnorm(n,c->c[l].n2,c->c[l].r2,dn,d);
    for(int i=0;i<n*D;i++)c->t1[i]=d[i]*c->c[l].d1[i];
    mm(1,0,D,D,n,1,c->t1,D,c->c[l].z,D,1,g->o,D); mm(0,0,n,D,D,1,c->t1,D,y->o,D,0,c->t3,D);
    for(int b=0;b<c->B;b++)for(int h=0;h<HD;h++){ float*S=c->c[l].p[h][b],*Q=c->dS; int o=b*T*D+h*DH;
      mm(0,1,T,T,DH,1,c->t3+o,D,c->c[l].v+o,D,0,Q,T); mm(1,0,T,DH,T,1,S,T,c->t3+o,D,0,c->dv+o,D);
      for(int i=0;i<T;i++){float s=0;for(int j=0;j<=i;j++)s+=S[i*T+j]*Q[i*T+j];for(int j=0;j<=i;j++)Q[i*T+j]=S[i*T+j]*(Q[i*T+j]-s);for(int j=i+1;j<T;j++)Q[i*T+j]=0;}
      mm(0,0,T,DH,T,1/sqrtf(DH),Q,T,c->c[l].k+o,D,0,c->dq+o,D); mm(1,0,T,DH,T,1/sqrtf(DH),Q,T,c->c[l].q+o,D,0,c->dk+o,D); }
    mm(1,0,D,D,n,1,c->dq,D,c->c[l].n1,D,1,g->q,D); mm(1,0,D,D,n,1,c->dk,D,c->c[l].n1,D,1,g->k,D); mm(1,0,D,D,n,1,c->dv,D,c->c[l].n1,D,1,g->v,D);
    mm(0,0,n,D,D,1,c->dq,D,y->q,D,0,dn,D); mm(0,0,n,D,D,1,c->dk,D,y->k,D,1,dn,D); mm(0,0,n,D,D,1,c->dv,D,y->v,D,1,dn,D);
    dnorm(n,c->c[l].n1,c->c[l].r1,dn,d);
  }
  for(int i=0;i<n;i++)for(int j=0;j<D;j++)G->e[c->in[i]*D+j]+=d[i*D+j]*c->m0[i*D+j]*8;
}
// four bits a weight: whole numbers from -7 to 7 and one scale a row, chosen to lose the least
static FILE*DUMP; // where the whole numbers and scales go when a model is handed over
static void q4(const float*a,float*b,int rows,int cols,float top){ for(int r=0;r<rows;r++){const float*x=a+r*cols;float mx=0;for(int j=0;j<cols;j++){float v=fabsf(x[j]);if(v>mx)mx=v;}
  float best=1e30f,bs=mx/top; for(int t=0;t<9;t++){float s=mx/top*(1-t*0.06f);if(s<=0)break;float er=0;for(int j=0;j<cols;j++){float k=roundf(x[j]/s);k=k>top?top:k<-top?-top:k;float z=x[j]-k*s;er+=z*z;}if(er<best){best=er;bs=s;}}
  if(DUMP)fwrite(&bs,4,1,DUMP);
  for(int j=0;j<cols;j++){float k=bs>0?roundf(x[j]/bs):0;k=k>top?top:k<-top?-top:k;if(DUMP)fputc((int)k,DUMP);b[r*cols+j]=k*bs;}}}
static void squeeze(const Par*a,Par*b){ q4(a->e,b->e,V,D,7); b->s=a->s; for(int l=0;l<L;l++){const Layer*x=&a->l[l];Layer*y=&b->l[l];q4(x->q,y->q,D,D,7);q4(x->k,y->k,D,D,7);q4(x->v,y->v,D,D,7);q4(x->o,y->o,D,D,7);q4(x->r,y->r,X,D,7);for(int e=0;e<X;e++){q4(x->a[e],y->a[e],H,D,7);q4(x->b[e],y->b[e],D,H,7);}} }
static uint16_t *ids; static int nid; static int *va; static int nva;
#define BLK 21000
static int isval(int i){return (i/BLK)%25==7;}
static void draw(W*c,uint64_t*s,int val){ c->B=BT; for(int b=0;b<BT;b++){int i; do i=rn(s)%(nid-T-2); while((isval(i)||isval(i+T+1))!=val||(val&&!(isval(i)&&isval(i+T+1)))); for(int t=0;t<T;t++){c->in[b*T+t]=ids[i+t];c->tg[b*T+t]=ids[i+t+1];}}}
static double eval(const Par*p,int val,int n){ uint64_t s=val?12345:54321; double a=0; for(int i=0;i<n;i+=NT){ for(int t=0;t<NT;t++)draw(w[t],&s,val); dispatch_apply(NT,dispatch_get_global_queue(0,0),^(size_t t){fwd(w[t],p,0);w[t]->loss=soft(w[t],0);}); for(int t=0;t<NT;t++)a+=w[t]->loss;} return a/((n+NT-1)/NT*NT); }
static char voc[V][64];
static void say(const Par*p,const char*start,int len,float temp,int topk,uint64_t seed){ // start: token ids separated by spaces
  W*c=w[0]; static int h[4096]; int n=0; const char*q=start; while(*q){h[n++]=strtol(q,(char**)&q,10);while(*q==' ')q++;}
  for(int i=0;i<n;i++)fputs(voc[h[i]],stdout);
  for(int g=0;g<len;g++){ int a=n>T?n-T:0; c->B=1; for(int t=0;t<T;t++)c->in[t]=a+t<n?h[a+t]:0; fwd(c,p,0); float*z=c->lg+(n-a-1)*V;
    int id[64];int m=0; for(int i=0;i<V;i++){int j=m<topk?m++:topk; if(j==topk){if(z[i]<=z[id[topk-1]])continue;j=topk-1;} while(j>0&&z[id[j-1]]<z[i]){id[j]=id[j-1];j--;} id[j]=i;}
    double s=0,pr[64]; for(int i=0;i<m;i++){pr[i]=exp((z[id[i]]-z[id[0]])/temp);s+=pr[i];} double u=ru(&seed)*s;int k=0;while(k<m-1&&(u-=pr[k])>0)k++; h[n++]=id[k]; if(voc[id[k]][0]=='\n'){puts("");break;} fputs(voc[id[k]],stdout);} puts(""); fflush(stdout); }
int main(int ac,char**av){ // train.bin dir minutes [load.bin] [quantize from share]
  char f[512]; const char*dir=av[1]; double mins=atof(av[2]); float qfrom=ac>4?atof(av[4]):0.7f;
  snprintf(f,512,"%s/ids.bin",dir); FILE*F=fopen(f,"rb"); fseek(F,0,2); nid=ftell(F)/2; rewind(F); ids=malloc(nid*2); fread(ids,2,nid,F); fclose(F);
  snprintf(f,512,"%s/vocab.txt",dir); F=fopen(f,"rb"); for(int i=0;i<V;i++){int n=fgetc(F);fread(voc[i],1,n,F);} fclose(F);
  P=calloc(1,sizeof(Par));Pq=calloc(1,sizeof(Par)); for(int t=0;t<NT;t++){w[t]=calloc(1,sizeof(W));w[t]->rs=99+t*7919;}
  float*pp=(float*)P; for(size_t i=0;i<NP;i++)pp[i]=gauss(&rs0);
  for(int i=0;i<V*D;i++)P->e[i]*=0.1f; P->s=1; for(int l=0;l<L;l++){Layer*y=&P->l[l];float a=1/sqrtf(D);for(int i=0;i<D*D;i++){y->q[i]*=a;y->k[i]*=a;y->v[i]*=a;y->o[i]*=a*0.3f;}for(int i=0;i<X*D;i++)y->r[i]*=0.02f;for(int e=0;e<X;e++)for(int i=0;i<H*D;i++){y->a[e][i]*=a;y->b[e][i]*=0.3f/sqrtf(H);}}
  if(ac>3&&av[3][0]!='-'){F=fopen(av[3],"rb");fread(P,sizeof(Par),1,F);fread(bias,sizeof bias,1,F);fclose(F);}
  size_t act=V*D+L*(4*D*D+X*D+K*2*H*D)+V*D; printf("%zu numbers, about %zu multiplied a word\n",NP,act-V*D);
  if(getenv("CHECK")){ pdrop=0; for(int l=0;l<L;l++){bias[l][0]=9;bias[l][1]=7;} /* hold the choice still while the numbers are nudged */ uint64_t s=5; draw(w[0],&s,0); memset(&w[0]->g,0,sizeof(Par)); fwd(w[0],P,1); soft(w[0],1); bwd(w[0],P); float*g=(float*)&w[0]->g;
    size_t off[]={3*D+1,ids[0]*D+3,V*D+5,V*D+D*D+7,V*D+2*D*D+9,V*D+3*D*D+11,V*D+4*D*D+3,V*D+4*D*D+X*D+13,V*D+4*D*D+X*D+X*H*D+17,V*D+sizeof(Layer)/4+21,NP-1};
    for(int i=0;i<11;i++){size_t o=off[i];float e=3e-2f,v=pp[o];pp[o]=v+e;fwd(w[0],P,0);double a=soft(w[0],0);pp[o]=v-e;fwd(w[0],P,0);double b=soft(w[0],0);pp[o]=v;printf("%zu  %.6f  %.6f\n",o,g[o],(a-b)/(2*e));} return 0; }
  if(mins>0){ float*m=calloc(NP,4),*u=calloc(NP,4); double t0=clock_gettime_nsec_np(CLOCK_MONOTONIC)/1e9,last=t0,el=0; long st=0; double av1=0; uint64_t s=777;
    while(el<mins*60){ el=clock_gettime_nsec_np(CLOCK_MONOTONIC)/1e9-t0; double fr=el/(mins*60); if(fr>1)fr=1; quant=fr>=qfrom; float lr=(st<300?(st+1)/300.f:1)*(0.0002f+0.0028f*0.5f*(1+cosf(3.14159f*fr)));
      const Par*use=P; if(quant){squeeze(P,Pq);use=Pq;}
      for(int t=0;t<NT;t++)draw(w[t],&s,0);
      dispatch_apply(NT,dispatch_get_global_queue(0,0),^(size_t t){W*c=w[t];memset(&c->g,0,sizeof(Par));memset(c->load,0,sizeof c->load);fwd(c,use,1);c->loss=soft(c,1);bwd(c,use);});
      double ls=0; for(int t=0;t<NT;t++)ls+=w[t]->loss/NT; av1=st?av1*0.99+ls*0.01:ls;
      float*g=(float*)&w[0]->g; for(int t=1;t<NT;t++)vDSP_vadd(g,1,(float*)&w[t]->g,1,g,1,NP); float iv=1.f/NT; vDSP_vsmul(g,1,&iv,g,1,NP); float nn; vDSP_svesq(g,1,&nn,NP); nn=sqrtf(nn); float cl=nn>1?1/nn:1;
      st++; float b1=1-powf(0.9f,st),b2=1-powf(0.98f,st);
      for(size_t i=0;i<NP;i++){float q=g[i]*cl;m[i]=0.9f*m[i]+0.1f*q;u[i]=0.98f*u[i]+0.02f*q*q;pp[i]-=lr*(m[i]/b1/(sqrtf(u[i]/b2)+1e-8f)+0.05f*pp[i]);}
      for(int l=0;l<L;l++)for(int e=0;e<X;e++){int q=0;for(int t=0;t<NT;t++)q+=w[t]->load[l][e];float me=(float)N*NT*K/X;bias[l][e]+=q<me?0.001f:-0.001f;}
      if(el+t0-last>30||el>=mins*60){last=el+t0; const Par*use2=P;if(quant){squeeze(P,Pq);use2=Pq;} printf("%5.1f min  step %ld  epochs %.1f  train %.3f  unseen %.3f%s\n",el/60,st,(double)st*N*NT/nid,av1,eval(use2,1,24),quant?"  four bits":"");fflush(stdout);}
    }
    snprintf(f,512,"%s/%s",dir,getenv("OUT")?getenv("OUT"):"model.bin"); F=fopen(f,"wb"); fwrite(P,sizeof(Par),1,F); fwrite(bias,sizeof bias,1,F); fclose(F); }
  squeeze(P,Pq); printf("unseen: %.3f as trained, %.3f at four bits\n",eval(P,1,60),eval(Pq,1,60));
  if(getenv("DUMP")){ DUMP=fopen(getenv("DUMP"),"wb"); squeeze(P,Pq); fwrite(&P->s,4,1,DUMP); fwrite(bias,sizeof bias,1,DUMP); fclose(DUMP); DUMP=0;
    uint64_t s=4; double q[L][5]={0}; float mx[L][5]={0}; long c=0,ca[L]={0}; for(int i=0;i<12;i++){draw(w[0],&s,0);fwd(w[0],Pq,0);c+=N*D;for(int l=0;l<L;l++){float*z[4]={w[0]->c[l].q,w[0]->c[l].k,w[0]->c[l].v,w[0]->c[l].z};for(int k=0;k<4;k++)for(int j=0;j<N*D;j++){float v=fabsf(z[k][j]);q[l][k]+=v*v;if(v>mx[l][k])mx[l][k]=v;}
      for(int e=0;e<X;e++)for(int j=0;j<w[0]->c[l].m[e]*H;j++){float v=w[0]->c[l].a[e][j];if(v>0){q[l][4]+=v*v;ca[l]++;if(v>mx[l][4])mx[l][4]=v;}}}}
    for(int l=0;l<L;l++){printf("SIZES %d",l);for(int k=0;k<5;k++)printf(" %.4f %.4f",sqrt(q[l][k]/(k<4?c:ca[l])),mx[l][k]);printf(" awake %.3f\n",(double)ca[l]/(12.0*N*K*H));} }
  const char*st=getenv("START"); for(int i=0;i<6;i++){printf("\n[%d] ",i);say(Pq,st?st:"0",150,0.7f,30,1000+i*17);} return 0; }
