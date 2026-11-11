package httpx

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestWriteJSON(t *testing.T) {
	response := httptest.NewRecorder()
	WriteJSON(response, http.StatusCreated, map[string]string{"status": "ok"})
	if response.Code != http.StatusCreated || response.Header().Get("Content-Type") != "application/json" || response.Body.String() != `{"status":"ok"}` {
		t.Fatalf("write json: %d %#v %q", response.Code, response.Header(), response.Body.String())
	}
}

func TestWriteJSONMarshalFailure(t *testing.T) {
	response := httptest.NewRecorder()
	WriteJSON(response, http.StatusOK, make(chan int))
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("marshal failure status = %d", response.Code)
	}
}

func TestDecodeStrictRejectsUnknownFields(t *testing.T) {
	var input struct {
		Name string `json:"name"`
	}
	request := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"alice","extra":1}`))
	if err := DecodeStrict(request, &input); err == nil {
		t.Fatal("unknown field accepted")
	}
}

func TestDecodeIgnoresUnknownFields(t *testing.T) {
	var input struct {
		Name string `json:"name"`
	}
	request := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"alice","extra":1}`))
	if err := Decode(request, &input); err != nil || input.Name != "alice" {
		t.Fatalf("decode: %v %#v", err, input)
	}
}
