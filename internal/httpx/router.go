// Package httpx 提供 livehouse-user 与 livehouse-api 共用的 HTTP 组件：
// 路由、CORS、panic 恢复、JSON 编解码、客户端 IP 与按 key 限流。
package httpx

import (
	"maps"
	"net/http"
	"slices"
	"strings"
)

type Router struct {
	root *routeNode
}

type routeNode struct {
	children  map[string]*routeNode
	param     *routeNode
	paramName string
	handlers  map[string]http.HandlerFunc
}

// NewRouter 创建空路由表。
func NewRouter() *Router {
	return &Router{root: &routeNode{}}
}

// Handle 注册 handler。path 中的 {name} 匹配一个路径段。
func (r *Router) Handle(method, path string, handler http.HandlerFunc) {
	if method == "" || !strings.HasPrefix(path, "/") || handler == nil {
		panic("httpx: invalid route")
	}
	node := r.root
	for _, segment := range pathSegments(path) {
		if strings.HasPrefix(segment, "{") {
			name, ok := strings.CutSuffix(segment[1:], "}")
			if !ok || name == "" || strings.ContainsAny(name, "{}") {
				panic("httpx: invalid parameter in " + path)
			}
			if node.param == nil {
				node.param = &routeNode{}
				node.paramName = name
			} else if node.paramName != name {
				panic("httpx: conflicting parameters " + node.paramName + " and " + name)
			}
			node = node.param
			continue
		}
		if strings.ContainsAny(segment, "{}") {
			panic("httpx: parameter must occupy a complete segment in " + path)
		}
		if node.children == nil {
			node.children = make(map[string]*routeNode)
		}
		child := node.children[segment]
		if child == nil {
			child = &routeNode{}
			node.children[segment] = child
		}
		node = child
	}
	if node.handlers == nil {
		node.handlers = make(map[string]http.HandlerFunc)
	}
	if node.handlers[method] != nil {
		panic("httpx: duplicate route " + method + " " + path)
	}
	node.handlers[method] = handler
}

// GET 注册 GET 路由；未显式注册的 HEAD 请求由它处理。
func (r *Router) GET(path string, handler http.HandlerFunc) {
	r.Handle(http.MethodGet, path, handler)
}

// POST 注册 POST 路由。
func (r *Router) POST(path string, handler http.HandlerFunc) {
	r.Handle(http.MethodPost, path, handler)
}

// PATCH 注册 PATCH 路由。
func (r *Router) PATCH(path string, handler http.HandlerFunc) {
	r.Handle(http.MethodPatch, path, handler)
}

// DELETE 注册 DELETE 路由。
func (r *Router) DELETE(path string, handler http.HandlerFunc) {
	r.Handle(http.MethodDelete, path, handler)
}

func (r *Router) ServeHTTP(w http.ResponseWriter, request *http.Request) {
	node := r.root
	for _, segment := range pathSegments(request.URL.Path) {
		if child := node.children[segment]; child != nil {
			node = child
			continue
		}
		if node.param == nil {
			http.NotFound(w, request)
			return
		}
		request.SetPathValue(node.paramName, segment)
		node = node.param
	}
	if handler := node.handler(request.Method); handler != nil {
		handler(w, request)
		return
	}
	if node.handlers == nil {
		http.NotFound(w, request)
		return
	}
	w.Header().Set("Allow", allowedMethods(node.handlers))
	http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
}

// handler 返回方法对应的处理器；HEAD 未注册时回退到 GET。
func (n *routeNode) handler(method string) http.HandlerFunc {
	if handler := n.handlers[method]; handler != nil || method != http.MethodHead {
		return handler
	}
	return n.handlers[http.MethodGet]
}

// allowedMethods 生成 405 响应的 Allow 头。
func allowedMethods(handlers map[string]http.HandlerFunc) string {
	return strings.Join(slices.Sorted(maps.Keys(handlers)), ", ")
}

// pathSegments 按 "/" 拆分路径，注册与匹配共用同一规则。
func pathSegments(path string) []string {
	path = strings.Trim(path, "/")
	if path == "" {
		return nil
	}
	return strings.Split(path, "/")
}
