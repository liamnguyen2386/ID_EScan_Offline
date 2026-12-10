package main

import (
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed dashboard.html
var dashboardHTML []byte

//go:embed excel.js
var excelJS []byte

type Record struct {
	ID      string   `json:"id"`
	TS      int64    `json:"ts"`
	DateKey string   `json:"dateKey"`
	F       []string `json:"f"`
	Device  string   `json:"device,omitempty"`
}

type DeviceInfo struct {
	Name     string `json:"name"`
	LastSeen int64  `json:"lastSeen"`
	IP       string `json:"ip"`
}

type StoreData struct {
	Records    []Record              `json:"records"`
	DeletedIDs map[string]int64      `json:"deletedIds"`
	Devices    map[string]DeviceInfo `json:"devices"`
}

type ServerConfig struct {
	Pin string `json:"pin"`
}

type Server struct {
	mu         sync.Mutex
	dataDir    string
	dataPath   string
	configPath string
	port       int
	cfg        ServerConfig
	store      StoreData
}

func randomPin() string {
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		return fmt.Sprintf("%06d", time.Now().UnixNano()%900000+100000)
	}
	return fmt.Sprintf("%06d", n.Int64()+100000)
}

func resolveDataDir() string {
	exe, err := os.Executable()
	if err == nil {
		dir := filepath.Dir(exe)
		// Khi chạy bằng `go run`, binary nằm trong thư mục tạm -> dùng thư mục hiện tại
		if !strings.Contains(strings.ToLower(dir), "go-build") && !strings.HasPrefix(dir, os.TempDir()) {
			return dir
		}
	}
	wd, err := os.Getwd()
	if err == nil {
		return wd
	}
	return "."
}

func atomicWriteJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func newServer(dataDir string, port int) *Server {
	s := &Server{
		dataDir:    dataDir,
		dataPath:   filepath.Join(dataDir, "idescan-server-data.json"),
		configPath: filepath.Join(dataDir, "idescan-server-config.json"),
		port:       port,
		store: StoreData{
			Records:    []Record{},
			DeletedIDs: map[string]int64{},
			Devices:    map[string]DeviceInfo{},
		},
	}
	s.loadConfig()
	s.loadData()
	return s
}

func (s *Server) loadConfig() {
	b, err := os.ReadFile(s.configPath)
	if err == nil {
		var c ServerConfig
		if json.Unmarshal(b, &c) == nil && len(strings.TrimSpace(c.Pin)) >= 4 {
			s.cfg.Pin = strings.TrimSpace(c.Pin)
			return
		}
	}
	s.cfg.Pin = randomPin()
	_ = atomicWriteJSON(s.configPath, s.cfg)
}

func (s *Server) loadData() {
	b, err := os.ReadFile(s.dataPath)
	if err != nil {
		return
	}
	var d StoreData
	if err := json.Unmarshal(b, &d); err != nil {
		log.Printf("Cảnh báo: không đọc được %s (%v), khởi tạo trống.", s.dataPath, err)
		return
	}
	if d.Records == nil {
		d.Records = []Record{}
	}
	if d.DeletedIDs == nil {
		d.DeletedIDs = map[string]int64{}
	}
	if d.Devices == nil {
		d.Devices = map[string]DeviceInfo{}
	}
	sort.Slice(d.Records, func(i, j int) bool { return d.Records[i].TS < d.Records[j].TS })
	s.store = d
}

func (s *Server) saveDataLocked() error {
	sort.Slice(s.store.Records, func(i, j int) bool { return s.store.Records[i].TS < s.store.Records[j].TS })
	return atomicWriteJSON(s.dataPath, s.store)
}

func keyOf(f []string) string {
	parts := make([]string, len(f))
	for i, x := range f {
		parts[i] = strings.ToUpper(strings.TrimSpace(x))
	}
	return strings.Join(parts, "\x01")
}

func localDateKey(ts int64) string {
	t := time.UnixMilli(ts).Local()
	return t.Format("2006-01-02")
}

func isLoopbackRequest(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) validPin(r *http.Request) bool {
	got := strings.TrimSpace(r.Header.Get("X-Pin"))
	if got == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(s.cfg.Pin)) == 1
}

func (s *Server) authorized(r *http.Request) bool {
	return isLoopbackRequest(r) || s.validPin(r)
}

func setCORS(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Pin")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Cache-Control", "no-store")
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func detectLanIPs() []string {
	var preferred, others []string
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		nameLow := strings.ToLower(iface.Name)
		// Đẩy các card mạng ảo xuống cuối danh sách
		isVirtual := strings.Contains(nameLow, "virtual") ||
			strings.Contains(nameLow, "vmware") ||
			strings.Contains(nameLow, "vbox") ||
			strings.Contains(nameLow, "hyper-v") ||
			strings.Contains(nameLow, "vethernet") ||
			strings.Contains(nameLow, "docker") ||
			strings.Contains(nameLow, "wsl")

		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ipNet, ok := a.(*net.IPNet)
			if !ok || ipNet.IP == nil {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
				continue
			}
			ipStr := ip4.String()
			if !isVirtual && (strings.HasPrefix(ipStr, "192.168.") || strings.HasPrefix(ipStr, "10.") || ip4.IsPrivate()) {
				preferred = append(preferred, ipStr)
			} else {
				others = append(others, ipStr)
			}
		}
	}
	seen := map[string]bool{}
	var out []string
	for _, ip := range append(preferred, others...) {
		if !seen[ip] {
			seen[ip] = true
			out = append(out, ip)
		}
	}
	return out
}

func (s *Server) deletedIDSliceLocked() []string {
	out := make([]string, 0, len(s.store.DeletedIDs))
	for id := range s.store.DeletedIDs {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

func (s *Server) deviceSliceLocked() []DeviceInfo {
	out := make([]DeviceInfo, 0, len(s.store.Devices))
	for _, d := range s.store.Devices {
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].LastSeen > out[j].LastSeen })
	return out
}

func (s *Server) handlePing(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"app":        "ID_EScan_LAN",
		"version":    "1.0.0",
		"serverTime": time.Now().UnixMilli(),
	})
}

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	local := isLoopbackRequest(r)
	if !local && !s.validPin(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "Sai mã PIN kết nối."})
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	ips := detectLanIPs()
	urls := make([]string, 0, len(ips))
	for _, ip := range ips {
		urls = append(urls, fmt.Sprintf("http://%s:%d", ip, s.port))
	}

	resp := map[string]any{
		"ok":         true,
		"port":       s.port,
		"urls":       urls,
		"isLocal":    local,
		"count":      len(s.store.Records),
		"devices":    s.deviceSliceLocked(),
		"dataPath":   s.dataPath,
		"serverTime": time.Now().UnixMilli(),
	}
	if local {
		resp["pin"] = s.cfg.Pin
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleVerify(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "Mã PIN không đúng."})
		return
	}
	var req struct {
		Device string `json:"device"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req)

	s.mu.Lock()
	defer s.mu.Unlock()

	dev := strings.TrimSpace(req.Device)
	if dev != "" {
		s.store.Devices[dev] = DeviceInfo{Name: dev, LastSeen: time.Now().UnixMilli(), IP: clientIP(r)}
		_ = s.saveDataLocked()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"count":      len(s.store.Records),
		"serverTime": time.Now().UnixMilli(),
	})
}

func (s *Server) handleSync(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Chỉ hỗ trợ POST."})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "Mã PIN không đúng."})
		return
	}

	var req struct {
		Device     string   `json:"device"`
		Records    []Record `json:"records"`
		DeletedIDs []string `json:"deletedIds"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Dữ liệu JSON không hợp lệ."})
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UnixMilli()
	changed := false

	devName := strings.TrimSpace(req.Device)
	if devName != "" {
		s.store.Devices[devName] = DeviceInfo{Name: devName, LastSeen: now, IP: clientIP(r)}
		changed = true
	}

	// 1. Áp dụng danh sách ID đã xóa (tombstones)
	for _, delID := range req.DeletedIDs {
		delID = strings.TrimSpace(delID)
		if delID == "" {
			continue
		}
		if _, exists := s.store.DeletedIDs[delID]; !exists {
			s.store.DeletedIDs[delID] = now
			changed = true
		}
	}
	if len(s.store.DeletedIDs) > 0 {
		kept := s.store.Records[:0]
		for _, rec := range s.store.Records {
			if _, isDel := s.store.DeletedIDs[rec.ID]; !isDel {
				kept = append(kept, rec)
			} else {
				changed = true
			}
		}
		s.store.Records = kept
	}

	// 2. Tạo chỉ mục theo ID và theo 7 trường CCCD để chống trùng xuyên thiết bị
	byID := make(map[string]bool, len(s.store.Records))
	byKey := make(map[string]bool, len(s.store.Records))
	for _, rec := range s.store.Records {
		byID[rec.ID] = true
		byKey[keyOf(rec.F)] = true
	}

	added := 0
	duplicates := 0
	for _, in := range req.Records {
		if len(in.F) < 7 {
			continue
		}
		fields := make([]string, 7)
		for i := 0; i < 7; i++ {
			fields[i] = strings.TrimSpace(in.F[i])
		}
		id := strings.TrimSpace(in.ID)
		if id == "" {
			id = fmt.Sprintf("%d_%s", now, randomPin())
		}
		if _, isDel := s.store.DeletedIDs[id]; isDel {
			continue
		}
		if byID[id] {
			continue
		}
		k := keyOf(fields)
		if byKey[k] {
			duplicates++
			continue
		}
		ts := in.TS
		if ts <= 0 {
			ts = now
		}
		dk := strings.TrimSpace(in.DateKey)
		if dk == "" {
			dk = localDateKey(ts)
		}
		recDev := strings.TrimSpace(in.Device)
		if recDev == "" {
			recDev = devName
		}
		s.store.Records = append(s.store.Records, Record{
			ID:      id,
			TS:      ts,
			DateKey: dk,
			F:       fields,
			Device:  recDev,
		})
		byID[id] = true
		byKey[k] = true
		added++
		changed = true
	}

	if changed {
		if err := s.saveDataLocked(); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "Không ghi được tệp dữ liệu: " + err.Error()})
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"added":      added,
		"duplicates": duplicates,
		"records":    s.store.Records,
		"deletedIds": s.deletedIDSliceLocked(),
		"devices":    s.deviceSliceLocked(),
		"serverTime": now,
	})
}

func (s *Server) handleDelete(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Chỉ hỗ trợ POST."})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "Mã PIN không đúng."})
		return
	}
	var req struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil || strings.TrimSpace(req.ID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Thiếu ID cần xóa."})
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UnixMilli()
	id := strings.TrimSpace(req.ID)
	s.store.DeletedIDs[id] = now
	kept := s.store.Records[:0]
	for _, rec := range s.store.Records {
		if rec.ID != id {
			kept = append(kept, rec)
		}
	}
	s.store.Records = kept
	_ = s.saveDataLocked()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"records":    s.store.Records,
		"deletedIds": s.deletedIDSliceLocked(),
	})
}

func (s *Server) handleClear(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Chỉ hỗ trợ POST."})
		return
	}
	if !s.authorized(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "Mã PIN không đúng."})
		return
	}
	var req struct {
		Scope string `json:"scope"` // "all" hoặc "YYYY-MM-DD"
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Yêu cầu không hợp lệ."})
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UnixMilli()
	scope := strings.TrimSpace(req.Scope)
	removed := 0
	if scope == "" || scope == "all" {
		for _, rec := range s.store.Records {
			s.store.DeletedIDs[rec.ID] = now
			removed++
		}
		s.store.Records = []Record{}
	} else {
		kept := s.store.Records[:0]
		for _, rec := range s.store.Records {
			if rec.DateKey == scope {
				s.store.DeletedIDs[rec.ID] = now
				removed++
			} else {
				kept = append(kept, rec)
			}
		}
		s.store.Records = kept
	}
	_ = s.saveDataLocked()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"removed":    removed,
		"records":    s.store.Records,
		"deletedIds": s.deletedIDSliceLocked(),
	})
}

func (s *Server) handleResetPin(w http.ResponseWriter, r *http.Request) {
	setCORS(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !isLoopbackRequest(r) {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "Chỉ được đổi mã PIN ngay trên máy tính chạy server."})
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cfg.Pin = randomPin()
	_ = atomicWriteJSON(s.configPath, s.cfg)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "pin": s.cfg.Pin})
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func listenAvailable(startPort int) (net.Listener, int, error) {
	for p := startPort; p < startPort+20; p++ {
		ln, err := net.Listen("tcp", ":"+strconv.Itoa(p))
		if err == nil {
			return ln, p, nil
		}
	}
	return nil, 0, fmt.Errorf("không tìm thấy cổng trống từ %d đến %d", startPort, startPort+19)
}

func main() {
	portFlag := flag.Int("port", 8787, "Cổng mạng nội bộ (mặc định 8787)")
	noOpen := flag.Bool("no-open", false, "Không tự mở trình duyệt khi khởi động")
	dataDirFlag := flag.String("data-dir", "", "Thư mục lưu dữ liệu (mặc định cùng thư mục với file chạy)")
	flag.Parse()

	if envPort := os.Getenv("PORT"); envPort != "" {
		if p, err := strconv.Atoi(envPort); err == nil && p > 0 {
			*portFlag = p
		}
	}

	dataDir := strings.TrimSpace(*dataDirFlag)
	if dataDir == "" {
		dataDir = resolveDataDir()
	}

	ln, port, err := listenAvailable(*portFlag)
	if err != nil {
		log.Fatalf("Lỗi khởi động server: %v", err)
	}

	srv := newServer(dataDir, port)

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" && r.URL.Path != "/index.html" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(dashboardHTML)
	})
	mux.HandleFunc("/excel.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(excelJS)
	})
	mux.HandleFunc("/api/ping", srv.handlePing)
	mux.HandleFunc("/api/info", srv.handleInfo)
	mux.HandleFunc("/api/verify", srv.handleVerify)
	mux.HandleFunc("/api/sync", srv.handleSync)
	mux.HandleFunc("/api/delete", srv.handleDelete)
	mux.HandleFunc("/api/clear", srv.handleClear)
	mux.HandleFunc("/api/reset-pin", srv.handleResetPin)

	localURL := fmt.Sprintf("http://127.0.0.1:%d", port)
	lanIPs := detectLanIPs()

	fmt.Println("============================================================")
	fmt.Println("  ID EScan — TRAM DONG BO NOI BO (LAN) KHONG CAN CAI DAT")
	fmt.Println("============================================================")
	fmt.Printf("  Trang quan ly tren may nay : %s\n", localURL)
	if len(lanIPs) > 0 {
		for _, ip := range lanIPs {
			fmt.Printf("  Dia chi LAN cho dien thoai : http://%s:%d\n", ip, port)
		}
	} else {
		fmt.Println("  (Chua phat hien IP mang LAN, hay kiem tra ket noi Wi-Fi/mang day)")
	}
	fmt.Printf("  Ma PIN ket noi (6 so)      : %s\n", srv.cfg.Pin)
	fmt.Printf("  Tep luu du lieu            : %s\n", srv.dataPath)
	fmt.Println("------------------------------------------------------------")
	fmt.Println("  Giu cua so nay mo khi cac dien thoai dang quet.")
	fmt.Println("  Dong cua so nay (hoac nhan Ctrl+C) de dung tram dong bo.")
	fmt.Println("============================================================")

	if !*noOpen {
		go func() {
			time.Sleep(400 * time.Millisecond)
			openBrowser(localURL)
		}()
	}

	httpServer := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	if err := httpServer.Serve(ln); err != nil {
		log.Fatalf("Server dừng: %v", err)
	}
}
