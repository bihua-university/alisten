package netease

import (
	"bytes"
	"crypto/aes"
	"crypto/md5"
	"encoding/hex"
	"fmt"
	"strings"
)

const eapiKey = "e82ckenh8dichen8"

func pkcs7Padding(data []byte, blockSize int) []byte {
	padding := blockSize - len(data)%blockSize
	return append(data, bytes.Repeat([]byte{byte(padding)}, padding)...)
}

func aesEncryptECB(data, key []byte) []byte {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil
	}
	data = pkcs7Padding(data, block.BlockSize())
	out := make([]byte, len(data))
	for bs, be := 0, block.BlockSize(); bs < len(data); bs, be = bs+block.BlockSize(), be+block.BlockSize() {
		block.Encrypt(out[bs:be], data[bs:be])
	}
	return out
}

func encryptEApi(path, payload string) string {
	digest := md5.Sum([]byte(fmt.Sprintf("nobody%suse%smd5forencrypt", path, payload)))
	data := fmt.Sprintf("%s-36cd479b6b5-%s-36cd479b6b5-%x", path, payload, digest)
	return strings.ToUpper(hex.EncodeToString(aesEncryptECB([]byte(data), []byte(eapiKey))))
}
