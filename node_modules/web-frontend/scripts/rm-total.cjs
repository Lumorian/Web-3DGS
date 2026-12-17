const fs = require('fs');
const p = 'D:/HBuilderProjects/web3D/src/web-frontend/src/pages/Gallery/GalleryPage.tsx';
let c = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
c = c.replace(/  const \[totalCount\] = useState\(0\);\r?\n/, '');
c = c.replace(/      setTotalCount\(res\.total \|\| res\.data\.length\);\r?\n/, '');
fs.writeFileSync(p, c, 'utf8');
console.log('totalCount removed:', !c.includes('totalCount'));
