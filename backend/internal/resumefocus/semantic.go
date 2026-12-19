package resumefocus

import (
	"github.com/LinearBits/linear-bits/shared/textvec"
)

const (
	LocalSemanticEmbeddingModel = textvec.LocalSemanticEmbeddingModel
	LocalSemanticEmbeddingDims  = textvec.LocalSemanticEmbeddingDims
)

var TechSynonyms = textvec.TechSynonyms

func ComputeLocalSemanticEmbedding(text string) []float64 {
	return textvec.ComputeLocalSemanticEmbedding(text)
}
func CosineSimilarity(a, b []float64) float64 { return textvec.CosineSimilarity(a, b) }
func TokenizeSemanticTerms(text string) []string {
	return textvec.TokenizeSemanticTerms(text)
}
func StemToken(tok string) string { return textvec.StemToken(tok) }
func LexicalOverlapScore(queryTerms, docTerms []string) float64 {
	return textvec.LexicalOverlapScore(queryTerms, docTerms)
}
func IsHighSignalToken(tok string) bool { return textvec.IsHighSignalToken(tok) }
