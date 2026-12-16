import { Vector } from "../../SvgPlus/4.js";

const F45RAD = 1 / Math.tan( 3 * Math.PI / 8 );

export default {
    plain(size, border, borderRadius) {
        let inSize = size.sub(border);
        let g = borderRadius;;
        return [
            `
                <rect class = "card" x = "${border/2}" y = "${border/2}" width = "${inSize.x}"  height = "${inSize.y}" rx = "${g}" ry = "${g}" />
                
                <rect class = "card for-hover" x = "${border/2}" y = "${border/2}" width = "${inSize.x}"  height = "${inSize.y}" rx = "${g}" ry = "${g}" />
                <rect class = "outline for-hover" stroke-width = "${border}"  x = "${border/2}" y = "${border/2}" width = "${inSize.x}"  height = "${inSize.y}" rx = "${g}" ry = "${g}" />
                
                <rect class = "card for-active" x = "${border/2}" y = "${border/2}" width = "${inSize.x}"  height = "${inSize.y}" rx = "${g}" ry = "${g}" />
                <rect class = "outline for-active" stroke-width = "${border}"  x = "${border/2}" y = "${border/2}" width = "${inSize.x}"  height = "${inSize.y}" rx = "${g}" ry = "${g}" />
            `,
            0
        ]
    },

    folder(size, border, borderRadius) {
        let inSize = size.sub(border);
        let g = borderRadius;
        let w = inSize.x;
        let y = F45RAD;
    
        g = Math.min(w / (3 + 2 * y), g);
        let d0 = w - g * (3 + 2 * y);
        let b = d0 * 0.45
    
        let p1 = new Vector(border/2, border/2 + 2*g);
        let p2 = p1.addV(-g);
        let p3 = p2.add(g, -g);
        let p4 = p3.addH(b);

        let d1 = y*g/Math.sqrt(2)
        let p5 = p4.addH(y * g).add(d1)

        let p7 = p4.add(g * (1 + 2 * y), g)
        let p6 = p7.addH(-y * g).sub(d1)
        let p9 = p1.addH(w)
        let p8 = p9.sub(g)

        let h = inSize.y;
        let p10 = p9.addV(h - 3 * g);
        let p11 = p10.add(-g, g);

        let p13 = p1.addV(h - 3 * g);
        let p12 = p13.add(g, g);


        g = new Vector(g, g);
        let tabPath = `M${p1}L${p2}A${g},0,0,1,${p3}L${p4}A${g},0,0,1,${p5}L${p6}A${g},0,0,0,${p7}L${p8}A${g},0,0,1,${p9}Z`;
        let card = `M${p9}L${p10}A${g},0,0,1,${p11}L${p12}A${g},0,0,1,${p13}L${p1}Z`;
        let outline = `M${p1}L${p2}A${g},0,0,1,${p3}L${p4}A${g},0,0,1,${p5}L${p6}A${g},0,0,0,${p7}L${p8}A${g},0,0,1,${p9}L${p10}A${g},0,0,1,${p11}L${p12}A${g},0,0,1,${p13}Z`;
        return  [
            `
                <path class = "card" d = "${card}" />
                <path class = "tab" d = "${tabPath}" />
                
                <path class = "card for-hover" d = "${card}" />
                <path class = "tab for-hover" d = "${tabPath}" />
                <path class = "outline for-hover" stroke-width = "${border}"  d = "${outline}" />
                
                <path class = "card for-active" d = "${card}" />
                <path class = "tab for-active" d = "${tabPath}" />
                <path class = "outline for-active" stroke-width = "${border}" d = "${outline}" />
            `,
            2 * g.x
        ]
    }
};

