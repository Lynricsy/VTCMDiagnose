# pyright: reportMissingImports=false, reportOperatorIssue=false, reportArgumentType=false

import base64
import json
from typing import List, Dict, Optional, Union
from pyecharts.charts import Graph
from pyecharts import options as opts
from pyecharts.globals import CurrentConfig, ThemeType
import webbrowser
import os
from pyecharts.commons.utils import JsCode

# ── Fix: assets.pyecharts.org SSL certificate expired ────────────────
# Use jsdelivr as a reliable alternative CDN for ECharts.
CurrentConfig.ONLINE_HOST = "https://cdn.jsdelivr.net/npm/echarts@5.4.3/dist/"


def _normalize_label_text(value: Union[str, int, float]) -> str:
    return " ".join(str(value).strip().split())


def _split_label_lines(text: str, max_chars_per_line: int) -> List[str]:
    if not text:
        return [""]

    words = text.split(" ")
    if len(words) <= 1:
        return [
            text[i : i + max_chars_per_line]
            for i in range(0, len(text), max_chars_per_line)
        ]

    lines: List[str] = []
    current_line = words[0]
    for word in words[1:]:
        candidate = f"{current_line} {word}"
        if len(candidate) <= max_chars_per_line:
            current_line = candidate
        else:
            lines.append(current_line)
            current_line = word
    lines.append(current_line)
    return lines


def _format_graph_label(
    value: Union[str, int, float],
    max_chars_per_line: int = 14,
    max_lines: int = 2,
) -> str:
    normalized = _normalize_label_text(value)
    wrapped_lines = _split_label_lines(normalized, max_chars_per_line)
    if len(wrapped_lines) <= max_lines:
        return "\n".join(wrapped_lines)

    visible_lines = wrapped_lines[:max_lines]
    tail = visible_lines[-1]
    max_visible_chars = max(1, max_chars_per_line - 1)
    visible_lines[-1] = f"{tail[:max_visible_chars].rstrip()}…"
    return "\n".join(visible_lines)


def draw_network_graph(
    nodes: List[Dict[str, Union[str, int, float]]],
    edges: List[Dict[str, str]],
    categories: Optional[List[Dict[str, Union[str, Dict]]]] = None,
    output_file: str = "network_graph.html",
    title: str = "Relationship Graph",
    theme: str = ThemeType.DARK,
    node_size: Union[int, str] = "auto",
    label_position: str = "inside",
    force_repulsion: Union[int, List[int]] = 100,
    force_gravity: float = 0.01,
    edge_length: Union[int, List[int]] = 50,
    auto_open: bool = True,
) -> Graph:
    """
    Draw an interactive relationship graph.
    """
    node_name_map = {
        str(node["id"]): _normalize_label_text(node.get("name", node["id"]))
        for node in nodes
    }
    _name_map_b64 = base64.b64encode(
        json.dumps(node_name_map, ensure_ascii=True).encode()
    ).decode()
    # Convert node data into pyecharts graph nodes.
    formatted_nodes = []
    for node in nodes:
        node_id = str(node["id"])
        node_label = node_name_map.get(node_id, node_id)

        if node_size == "auto":
            base_size = 16
            value = float(node.get("value", 0))
            size = base_size + (value**0.5) * 1.4
            size = max(16, min(34, size))
        else:
            size = node.get("symbol_size", node_size)

        formatted_nodes.append(
            opts.GraphNode(
                name=node_id,
                symbol_size=size,
                value=node.get("value", 0),
                category=node.get("category", 0),
                label_opts=opts.LabelOpts(
                    is_show=True,
                    position=label_position,
                    formatter=_format_graph_label(node_label),
                    color="#fff" if theme == ThemeType.DARK else "#333",
                    font_size=11,
                    font_style="normal",
                ),
            )
        )

    # Convert edge data into pyecharts graph links.
    formatted_edges = [
        opts.GraphLink(
            source=edge["source"],
            target=edge["target"],
            value=edge.get("value", 1),
            symbol=["none", "arrow"],
        )
        for edge in edges
    ]

    # Default category configuration.
    if not categories:
        categories = [{"name": "Default", "itemStyle": {"color": "#4FC6F9"}}]

    # Build the interactive graph.
    graph = (
        Graph(
            init_opts=opts.InitOpts(
                theme=theme, width="100%", height="800px", page_title=title
            )
        )
        .add(
            series_name="Relations",
            nodes=formatted_nodes,
            links=formatted_edges,
            categories=categories,
            layout="force",
            is_roam=True,
            emphasis_opts=opts.EmphasisOpts(
                focus="adjacency", itemstyle_opts=opts.ItemStyleOpts(border_width=2)
            ),
            linestyle_opts=opts.LineStyleOpts(
                width=1, curve=0.1, opacity=0.7, color="source"
            ),
            edge_label=opts.LabelOpts(is_show=False, color="#999"),
            repulsion=force_repulsion,
            gravity=force_gravity,
            edge_length=edge_length,
            is_layout_animation=True,
            is_draggable=True,
        )
        .set_global_opts(
            title_opts=opts.TitleOpts(
                title=title,
                pos_left="center",
                title_textstyle_opts=opts.TextStyleOpts(font_size=20),
            ),
            legend_opts=opts.LegendOpts(
                pos_left="2%",
                pos_top="5%",
                orient="vertical",
                item_width=20,
                item_height=14,
            ),
            tooltip_opts=opts.TooltipOpts(
                trigger="item",
                formatter=JsCode(
                    "function(params){"
                    "var nameMap=JSON.parse(atob('" + _name_map_b64 + "'));"
                    "var resolve=function(k){return nameMap[String(k)]||String(k||'')};"
                    "if(params.dataType==='node'){"
                    "var v=params.data&&params.data.value!==undefined?params.data.value:'-';"
                    "var k=params.data&&params.data.name?params.data.name:params.name;"
                    "var full=resolve(k);"
                    "var wrap=function(s,n){if(!s)return '';var words=s.split(/\\s+/),lines=[],cur='';for(var i=0;i<words.length;i++){var w=words[i];if(cur&&(cur.length+1+w.length)>n){lines.push(cur);cur=w;}else{cur=cur?(cur+' '+w):w;}}if(cur)lines.push(cur);return lines.join('<br>');};"
                    "return '<b style=font-size:14px>'+wrap(full,30)+'</b><br>Value: '+v;"
                    "}"
                    "var s=resolve(params.data&&params.data.source?params.data.source:'');"
                    "var t=resolve(params.data&&params.data.target?params.data.target:'');"
                    "return '<b>'+wrap(s,30)+'</b> \\\\\\\\u2192 <b>'+wrap(t,30)+'</b>';"
                    "}"
                ),
            ),
        )
    )

    graph.render(output_file)

    if auto_open and os.path.exists(output_file):
        webbrowser.open(f"file://{os.path.abspath(output_file)}")

    return graph
